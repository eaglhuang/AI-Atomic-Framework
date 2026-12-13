import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Regression for the editor pre-tool hook cost on every tool call:
// - piped editor payloads must survive the CLI entry (Windows dropped them),
// - read-only tools must not inspect the repository at all,
// - non-commit tools must not scan the repo-wide dirty worktree,
// - task audits must resolve the git common dir once, not once per task.

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const runModule = pathToFileURL(path.join(repoRoot, 'packages/cli/src/commands/integration/run.ts')).href;
const closureModule = pathToFileURL(path.join(repoRoot, 'packages/cli/src/commands/framework-development/closure-packet-schema/implementation.ts')).href;

interface ProbeOutput { readonly result: Record<string, any>; readonly gitCalls: readonly string[]; }

const gitTracePrelude = `
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const gitCalls = [];
for (const name of ['spawnSync', 'execFileSync', 'spawn', 'execFile']) {
  const original = childProcess[name];
  childProcess[name] = function (file, args, ...rest) {
    if (/^git(\\.exe)?$/i.test(String(file).split(/[\\\\/]/).pop() ?? '')) gitCalls.push(Array.isArray(args) ? args.join(' ') : '');
    return original.call(this, file, args, ...rest);
  };
}
syncBuiltinESMExports();
`;

function runHookProbe(cwd: string, payload: unknown, extraEnv: NodeJS.ProcessEnv = {}): ProbeOutput {
  const script = `${gitTracePrelude}
const { runIntegration } = await import(${JSON.stringify(runModule)});
const result = await runIntegration(['hook', 'pre-tool', '--editor', 'claude-code', '--cwd', ${JSON.stringify(cwd)}, '--json']);
process.stdout.write(JSON.stringify({ result, gitCalls }));`;
  const child = spawnSync(process.execPath, ['--strip-types', '--input-type=module', '-e', script], {
    cwd: repoRoot,
    input: payload === undefined ? undefined : JSON.stringify(payload),
    encoding: 'utf8',
    env: { ...process.env, ATM_HOOK_NO_STDIN: '', ...extraEnv },
    timeout: 120_000
  });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  return JSON.parse(child.stdout) as ProbeOutput;
}

function git(cwd: string, args: readonly string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
}

function createFixtureRepo(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'atm-pre-tool-perf-'));
  git(root, ['init', '-q']);
  writeFileSync(path.join(root, 'README.md'), '# fixture\n');
  writeFileSync(path.join(root, 'untracked.txt'), 'dirty\n');
  return root;
}

const worktreeScanCalls = (calls: readonly string[]) => calls.filter((entry) => entry === 'diff --name-only' || entry === 'diff --cached --name-only' || entry === 'ls-files --others --exclude-standard');

function testReadOnlyToolSkipsRepositoryInspection(root: string) {
  const { result, gitCalls } = runHookProbe(root, { tool_name: 'Read', tool_input: { file_path: path.join(root, 'README.md') } });
  assert.equal(result.ok, true);
  assert.equal(result.evidence.toolName, 'Read', 'piped claude-code payload must reach the hook');
  assert.equal(result.evidence.fastPath, 'read-only-tool');
  assert.deepEqual(gitCalls, [], 'read-only tool must not spawn git');
  console.log('ok read-only tool takes the fast path with zero git spawns');
}

function testReadOnlyToolWithCommandTakesFullPath(root: string) {
  const { result } = runHookProbe(root, { tool_name: 'Read', tool_input: { command: 'git add -A' } });
  assert.equal(result.evidence.fastPath, undefined, 'a read-only tool name carrying a command must not skip the gateway');
  assert.equal(result.ok, false, 'raw git mutation must stay blocked');
  console.log('ok read-only tool name with a command fails closed to the full path');
}

function testUnknownToolTakesFullPath(root: string) {
  const { result } = runHookProbe(root, { tool_name: 'SomeNewTool', tool_input: { file_path: 'README.md' } });
  assert.equal(result.evidence.fastPath, undefined);
  assert.equal(result.evidence.toolName, 'SomeNewTool');
  console.log('ok unknown tool takes the full path');
}

function testEditDoesNotScanDirtyWorktree(root: string) {
  const { result, gitCalls } = runHookProbe(root, { tool_name: 'Edit', tool_input: { file_path: path.join(root, 'README.md'), old_string: 'a', new_string: 'b' } });
  assert.equal(result.evidence.toolName, 'Edit');
  assert.deepEqual(result.evidence.toolFiles.map((entry: string) => path.basename(entry)), ['README.md']);
  assert.deepEqual(worktreeScanCalls(gitCalls), []);
  assert.equal(gitCalls.filter((entry) => entry.startsWith('rev-parse')).length, 1, `worktree readiness must coalesce rev-parse probes: ${gitCalls.join(' | ')}`);
  console.log('ok edit inspects declared files only, one rev-parse spawn');
}

function testBashWithoutFilesDoesNotScanDirtyWorktree(root: string) {
  const { result, gitCalls } = runHookProbe(root, { tool_name: 'Bash', tool_input: { command: 'npm test' } });
  assert.equal(result.evidence.toolName, 'Bash');
  assert.deepEqual(worktreeScanCalls(gitCalls), []);
  console.log('ok bash without files skips the dirty-worktree scan');
}

function testGitCommitStillReadsDirtyWorktree(root: string) {
  const { result, gitCalls } = runHookProbe(root, { tool_name: 'Bash', tool_input: { command: 'git commit -m x' } });
  assert.equal(result.ok, false, 'raw git commit stays blocked');
  assert.ok(worktreeScanCalls(gitCalls).length > 0, 'commit verdict may depend on the dirty set, so it is still read');
  console.log('ok git commit intent keeps the dirty-worktree scan');
}

function testIdleOpenStdinIsBounded(root: string) {
  const script = `
const { readHookInvocationStdinPayload } = await import(${JSON.stringify(runModule.replace('integration/run.ts', 'integration-hooks.ts'))});
const started = Date.now();
const value = await readHookInvocationStdinPayload([]);
process.stdout.write(JSON.stringify({ value, elapsed: Date.now() - started }));`;
  const child = spawnSync(process.execPath, ['--strip-types', '--input-type=module', '-e', `
import { spawn } from 'node:child_process';
const probe = spawn(process.execPath, ['--strip-types', '--input-type=module', '-e', ${JSON.stringify(script)}], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, ATM_HOOK_STDIN_TIMEOUT_MS: '300', ATM_HOOK_NO_STDIN: '' } });
let out = ''; probe.stdout.on('data', (chunk) => { out += chunk; });
probe.on('exit', (code) => { process.stdout.write(JSON.stringify({ code, out })); probe.stdin.destroy(); });
`], { cwd: root, encoding: 'utf8', timeout: 60_000 });
  assert.equal(child.status, 0, child.stderr);
  const outer = JSON.parse(child.stdout) as { code: number; out: string };
  assert.equal(outer.code, 0);
  const inner = JSON.parse(outer.out) as { value: unknown; elapsed: number };
  assert.equal(inner.value, null);
  assert.ok(inner.elapsed >= 250, `idle pipe should wait for the bound, waited ${inner.elapsed}ms`);
  console.log('ok idle open stdin pipe resolves null at the timeout and the process exits');
}

function testAuditResolvesCommonDirOnce(root: string) {
  const tasksDir = path.join(root, '.atm', 'history', 'tasks');
  mkdirSync(tasksDir, { recursive: true });
  for (let index = 1; index <= 5; index += 1) {
    writeFileSync(path.join(tasksDir, `TASK-PERF-000${index}.json`), JSON.stringify({ workItemId: `TASK-PERF-000${index}`, status: 'open', target_repo: 'some-other-repo', planning_repo: 'planning' }));
  }
  const script = `${gitTracePrelude}
const { auditTasks } = await import(${JSON.stringify(closureModule)});
auditTasks(${JSON.stringify(root)});
process.stdout.write(JSON.stringify({ commonDirCalls: gitCalls.filter((entry) => entry === 'rev-parse --git-common-dir').length }));`;
  const child = spawnSync(process.execPath, ['--strip-types', '--input-type=module', '-e', script], { cwd: repoRoot, encoding: 'utf8', timeout: 120_000 });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const { commonDirCalls } = JSON.parse(child.stdout) as { commonDirCalls: number };
  assert.equal(commonDirCalls, 1, 'git common dir must be resolved once per cwd, not once per task');
  console.log('ok task audit resolves the git common dir once for 5 target-repo tasks');
}

// Cold start: the hook must not pay module-load cost for the whole command
// surface. The bound is a ratio against the module graph measured in the same
// run (never a fixed count or wall-clock), overridable through
// ATM_HOOK_COLD_START_MAX_MODULE_RATIO. Measured when introduced: 344 of 1058.
const atmEntryModule = pathToFileURL(path.join(repoRoot, 'packages/cli/src/atm.ts')).href;
const moduleCountPrelude = `
import { registerHooks } from 'node:module';
const loaded = new Set();
registerHooks({ load(url, context, nextLoad) { loaded.add(url); return nextLoad(url, context); } });
`;

function runModuleCountProbe(body: string, payload?: unknown): { readonly count: number; readonly loaded: readonly string[] } {
  const script = `${moduleCountPrelude}${body}
process.stdout.write('\\n' + JSON.stringify({ count: loaded.size, loaded: [...loaded] }) + '\\n');`;
  const child = spawnSync(process.execPath, ['--strip-types', '--no-warnings', '--input-type=module', '-e', script], {
    cwd: repoRoot,
    input: payload === undefined ? undefined : JSON.stringify(payload),
    encoding: 'utf8',
    env: { ...process.env, ATM_HOOK_NO_STDIN: '' },
    timeout: 180_000,
    maxBuffer: 64 * 1024 * 1024
  });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  // The hook itself prints its JSON result, so the probe report is the last line.
  return JSON.parse(child.stdout.trimEnd().split(/\r?\n/).pop() ?? '');
}

function testHookDoesNotLoadWholeCommandSurface(root: string) {
  const hook = runModuleCountProbe(`
const { runCli } = await import(${JSON.stringify(atmEntryModule)});
await runCli(['integration', 'hook', 'pre-tool', '--editor', 'claude-code', '--cwd', ${JSON.stringify(root)}, '--json']);`,
  { tool_name: 'Read', tool_input: { file_path: path.join(root, 'README.md') } });
  const entrySource = readFileSync(path.join(repoRoot, 'packages/cli/src/atm.ts'), 'utf8');
  const lazyCommandModules = [...entrySource.matchAll(/import\('(\.\/commands\/[^']+)'\)/g)].map((entry) => entry[1]);
  assert.ok(lazyCommandModules.length > 30, 'command runners must stay lazily loaded in atm.ts');
  const surface = runModuleCountProbe(`
await Promise.all(${JSON.stringify(lazyCommandModules)}.map((entry) => import(new URL(entry, ${JSON.stringify(atmEntryModule)}).href)));`);
  const maxRatio = Number(process.env.ATM_HOOK_COLD_START_MAX_MODULE_RATIO ?? 0.5);
  const ratio = hook.count / surface.count;
  assert.ok(ratio <= maxRatio, `hook path loaded ${hook.count} of ${surface.count} modules (${ratio.toFixed(2)} > ${maxRatio}); keep command modules lazy`);
  for (const heavy of ['/commands/tasks.ts', '/commands/taskflow.ts', '/commands/team.ts', '/commands/broker.ts', '/commands/hook.ts']) {
    assert.ok(!hook.loaded.some((url) => url.endsWith(heavy)), `hook path must not load ${heavy}`);
  }
  console.log(`ok hook cold start loads ${hook.count} of ${surface.count} command-surface modules (${ratio.toFixed(2)})`);
}

const root = createFixtureRepo();
try {
  testReadOnlyToolSkipsRepositoryInspection(root);
  testReadOnlyToolWithCommandTakesFullPath(root);
  testUnknownToolTakesFullPath(root);
  testEditDoesNotScanDirtyWorktree(root);
  testBashWithoutFilesDoesNotScanDirtyWorktree(root);
  testGitCommitStillReadsDirtyWorktree(root);
  testIdleOpenStdinIsBounded(root);
  testAuditResolvesCommonDirOnce(root);
  testHookDoesNotLoadWholeCommandSurface(root);
} finally {
  rmSync(root, { recursive: true, force: true });
}
