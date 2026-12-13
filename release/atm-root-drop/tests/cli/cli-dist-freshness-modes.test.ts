import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decideFreshnessAction } from '../../scripts/lib/runner-artifact-policy.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const script = path.join(root, 'scripts', 'validate-cli-dist-freshness.ts');

// Decision table. Strict, release context and unknown base always run the full check (fail-closed).
const none: string[] = [];
const some = ['packages/cli/dist/atm.js'];
assert.equal(decideFreshnessAction({ mode: 'strict', releaseContext: false, changedArtifactPaths: none }), 'full-check');
assert.equal(decideFreshnessAction({ mode: 'strict', releaseContext: false, changedArtifactPaths: null }), 'full-check');
for (const mode of ['transition', 'source-only'] as const) {
  assert.equal(decideFreshnessAction({ mode, releaseContext: true, changedArtifactPaths: none }), 'full-check');
  assert.equal(decideFreshnessAction({ mode, releaseContext: false, changedArtifactPaths: null }), 'full-check');
  assert.equal(decideFreshnessAction({ mode, releaseContext: false, changedArtifactPaths: none }), 'skip-artifacts-unchanged');
}
assert.equal(decideFreshnessAction({ mode: 'transition', releaseContext: false, changedArtifactPaths: some }), 'full-check');
assert.equal(decideFreshnessAction({ mode: 'source-only', releaseContext: false, changedArtifactPaths: some }), 'fail-artifact-change');

// End to end in a throwaway repo: only the exits that happen before any build are exercised.
const policy = (mode: string) => JSON.stringify({ schemaId: 'atm.runnerArtifactPolicy.v1', specVersion: '0.1.0', mode, pathClasses: { artifact: ['packages/cli/dist/**'], source: ['src/**'] } });
function git(cwd: string, ...args: string[]) { return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' }).trim(); }
function scenario(mode: string, touchArtifact: boolean) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'freshness-modes-'));
  try {
    git(dir, 'init', '-q');
    mkdirSync(path.join(dir, 'docs/governance'), { recursive: true });
    mkdirSync(path.join(dir, 'packages/cli/dist'), { recursive: true });
    writeFileSync(path.join(dir, 'docs/governance/runner-artifact-policy.json'), policy(mode));
    writeFileSync(path.join(dir, 'packages/cli/dist/atm.js'), 'a');
    git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'base');
    const base = git(dir, 'rev-parse', 'HEAD');
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'src/x.ts'), 'x');
    if (touchArtifact) writeFileSync(path.join(dir, 'packages/cli/dist/atm.js'), 'b');
    git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'pr');
    const result = spawnSync(process.execPath, ['--strip-types', script, '--base', base], { cwd: dir, encoding: 'utf8' });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const skipped = scenario('transition', false);
assert.equal(skipped.status, 0, skipped.output); assert.match(skipped.output, /skipped/);
const skippedSourceOnly = scenario('source-only', false);
assert.equal(skippedSourceOnly.status, 0, skippedSourceOnly.output);
const rejected = scenario('source-only', true);
assert.equal(rejected.status, 1); assert.match(rejected.output, /release-sync commit/);
console.log('cli-dist-freshness-modes ok');
