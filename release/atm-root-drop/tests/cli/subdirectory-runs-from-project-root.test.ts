import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// An agent that cd's into src/ and runs ATM must reach the project, not be
// told to bootstrap a second, nested ATM install there. An independent Git
// repository nested inside the project is never redirected to its parent.
const publicCli = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'packages', 'cli', 'src', 'atm-public.ts')).href;
function atmIn(processCwd: string, args: string[]) {
  const script = `const { runPublicCli } = await import(${JSON.stringify(publicCli)}); process.exitCode = await runPublicCli(JSON.parse(process.argv[1]));`;
  const run = spawnSync(process.execPath, ['--strip-types', '--input-type=module', '-e', script, JSON.stringify([...args, '--json'])], { cwd: processCwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const out = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  return JSON.parse(out.slice(out.indexOf('{')));
}
const git = (cwd: string, args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const same = (left: string, right: string) => realpathSync(left).toLowerCase() === realpathSync(right).toLowerCase();

const codes = (result: { messages?: Array<{ code?: string }> }) => (result.messages ?? []).map((entry) => entry.code);

const root = mkdtempSync(path.join(os.tmpdir(), 'subdir-root-'));
const project = path.join(root, 'shop');
try {
  mkdirSync(path.join(project, 'src', 'deep'), { recursive: true });
  git(project, ['init', '-q']);
  git(project, ['config', 'user.name', 'N']);
  git(project, ['config', 'user.email', 'n@example.com']);
  atmIn(project, ['bootstrap', '--cwd', project]);
  git(project, ['add', '-A']);
  git(project, ['commit', '-qm', 'init', '--no-verify']);

  for (const args of [['next'], ['next', '--cwd', '.']]) {
    const result = atmIn(path.join(project, 'src', 'deep'), args);
    assert.notEqual(result.evidence?.nextAction?.status, 'needs-bootstrap', `${args.join(' ')} from src/deep must not ask for bootstrap`);
    assert.ok(same(result.cwd, project), `${args.join(' ')} runs in the project root, got ${result.cwd}`);
    if (args.length === 1) {
      const redirect = result.messages.find((entry: { code?: string }) => entry.code === 'ATM_PROJECT_ROOT_REDIRECTED');
      assert.ok(redirect, 'a redirect to an ancestor marker is reported, never silent');
      assert.ok(same(redirect.data.projectRoot, project));
    }
  }
  assert.equal(existsSync(path.join(project, 'src', '.atm')), false, 'no nested .atm was created');

  // Install-style commands keep targeting the directory they run in.
  const sandbox = path.join(project, 'src', 'sandbox');
  mkdirSync(sandbox);
  atmIn(sandbox, ['init']);
  assert.ok(existsSync(path.join(sandbox, '.atm', 'config.json')), 'init in a subdirectory initializes that subdirectory');
  rmSync(path.join(sandbox, '.atm'), { recursive: true, force: true });

  // An explicit, different --cwd is respected.
  const explicit = atmIn(project, ['next', '--cwd', path.join(project, 'src')]);
  assert.ok(same(explicit.cwd, path.join(project, 'src')));

  // A nested independent repository keeps its own (unbootstrapped) identity.
  const nested = path.join(project, 'vendor', 'lib');
  mkdirSync(nested, { recursive: true });
  git(nested, ['init', '-q']);
  const nestedResult = atmIn(nested, ['next']);
  assert.ok(same(nestedResult.cwd, nested), 'a nested git repository is not redirected to its parent');
  assert.equal(nestedResult.evidence?.nextAction?.status, 'needs-bootstrap');

  // A directory nested in an enclosing Git repository that carries no ATM marker
  // anywhere on the way up is never adopted into that repository: ATM keeps the
  // documented fallback (run in place) and says so in a structured message.
  const outer = path.join(root, 'outer');
  const inner = path.join(outer, 'nested', 'deep');
  mkdirSync(inner, { recursive: true });
  git(outer, ['init', '-q']);
  for (const [processCwd, args] of [[inner, ['next']], [outer, ['next', '--cwd', inner]]] as Array<[string, string[]]>) {
    const unresolved = atmIn(processCwd, args);
    assert.ok(same(unresolved.cwd, inner), `${args.join(' ')} stays in the nested directory, got ${unresolved.cwd}`);
    assert.ok(codes(unresolved).includes('ATM_PROJECT_ROOT_UNRESOLVED'), 'unresolved root is reported');
    assert.ok(!codes(unresolved).includes('ATM_PROJECT_ROOT_REDIRECTED'));
    const notice = unresolved.messages.find((entry: { code?: string }) => entry.code === 'ATM_PROJECT_ROOT_UNRESOLVED');
    assert.ok(same(notice.data.enclosingGitRoot, outer));
    assert.equal(notice.data.fallback, 'run-in-place');
    assert.equal(unresolved.evidence?.nextAction?.status, 'needs-bootstrap');
  }
  assert.equal(existsSync(path.join(outer, '.atm')), false, 'the enclosing repository was not touched');

  // The nearest marker wins: a nested project with its own marker is not redirected
  // to an outer project's marker, and a repository root with no parent is silent.
  atmIn(outer, ['bootstrap', '--cwd', outer]);
  atmIn(inner, ['init']);
  const nearest = atmIn(inner, ['next']);
  assert.ok(same(nearest.cwd, inner), 'nearest marker is the nested project itself');
  assert.ok(!codes(nearest).includes('ATM_PROJECT_ROOT_REDIRECTED'));
  assert.ok(!codes(nearest).includes('ATM_PROJECT_ROOT_UNRESOLVED'));
  const atRoot = atmIn(outer, ['next']);
  assert.ok(!codes(atRoot).includes('ATM_PROJECT_ROOT_UNRESOLVED'), 'a repository root is not an unresolved subdirectory');
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log('ok: commands run from a subdirectory resolve the ATM project root');
