import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inferFrameworkTargetRepoFromTasks } from '../../packages/cli/src/commands/framework-development/closure-packet-schema/implementation.ts';
import { ledgerMatchCachePath, taskScanCachePath } from '../../packages/cli/src/commands/framework-development/task-scan-cache.ts';
import { readActiveTaskDirectionLocks, withPreToolLockSnapshot } from '../../packages/cli/src/commands/task-direction/active-locks.ts';

// The pre-tool speedups must never answer differently from a full read,
// and a subagent must not write a file only a sibling subagent's task covers.

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const atmEntry = pathToFileURL(path.join(repoRoot, 'packages/cli/src/atm.ts')).href;
const bash = (command: string) => ({ tool_name: 'Bash', tool_input: { command } });

function hook(cwd: string, payload: unknown): { readonly status: number; readonly result: Record<string, any> } {
  const script = `const { runCli } = await import(${JSON.stringify(atmEntry)});
process.exitCode = await runCli(['integration', 'hook', 'pre-tool', '--editor', 'claude-code', '--cwd', ${JSON.stringify(cwd)}, '--json']);`;
  const child = spawnSync(process.execPath, ['--strip-types', '--no-warnings', '--input-type=module', '-e', script], {
    cwd: repoRoot, input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, ATM_HOOK_NO_STDIN: '', ATM_ACTOR_ID: '', ATM_COMMIT_ACTOR_ID: '' }, timeout: 180_000, maxBuffer: 64 * 1024 * 1024
  });
  return { status: child.status ?? -1, result: JSON.parse(child.stdout || child.stderr) };
}

const lookOnly = ['git status', 'git diff --stat HEAD~1', 'cat README.md'];

function fixture(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'atm-pre-tool-agents-'));
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
  const locks = path.join(root, '.atm', 'runtime', 'locks');
  mkdirSync(locks, { recursive: true });
  for (const [taskId, actorId, file] of [['TASK-AG-0001', 'actor-a', 'src/a.ts'], ['TASK-AG-0002', 'actor-b', 'src/b.ts']]) {
    const lock = { schemaId: 'atm.taskDirectionLock.v1', specVersion: '0.1.0', taskId, actorId, allowedFiles: [file], planningReadOnlyPaths: [], planningMirrorPaths: [], allowPlanningMirror: false, status: 'active', createdAt: new Date().toISOString() };
    writeFileSync(path.join(locks, `${taskId}.lock.json`), JSON.stringify({ status: 'active', actorId, files: [file], taskDirectionLock: lock }));
  }
  return root;
}

function testFullPathVerdicts(root: string) {
  for (const command of lookOnly) {
    const { result } = hook(root, bash(command));
    assert.equal(result.evidence.fastPath, undefined, command);
    assert.ok(result.evidence.frameworkStatus, `${command} takes the full check`);
  }
  for (const command of ['git status; git add -A', 'ls && git push']) {
    const { status, result } = hook(root, bash(command));
    assert.notEqual(status, 0, command);
    assert.equal(result.messages[0].code, 'ATM_RAW_GIT_MUTATION_BLOCKED', command);
  }
  console.log('ok look-only commands are checked like any other and chained raw git stays blocked');
}

// The indexed ledger read inside a pre-tool verdict must equal the full read after every change.
async function testLockIndexFollowsTheLedger() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'atm-lock-index-'));
  try {
    const tasks = path.join(root, '.atm', 'history', 'tasks');
    mkdirSync(tasks, { recursive: true });
    mkdirSync(path.join(root, '.atm', 'runtime'), { recursive: true });
    const ledger = path.join(tasks, 'TASK-L-0001.json');
    const write = (actorId: string, file = ledger) => {
      const taskId = path.basename(file, '.json');
      writeFileSync(file, JSON.stringify({ workItemId: taskId, claim: { actorId, leaseId: 'l', claimedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString(), ttlSeconds: 3600, files: ['src/a.ts'], state: 'active' },
        taskDirectionLock: { schemaId: 'atm.taskDirectionLock.v1', specVersion: '0.1.0', taskId, actorId, allowedFiles: ['src/a.ts'], planningReadOnlyPaths: [], planningMirrorPaths: [], allowPlanningMirror: false, status: 'active', createdAt: '2026-01-01T00:00:00.000Z' } }));
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 2100));
    const cache = path.join(root, ledgerMatchCachePath);
    const holders = (expected: string[], label: string) => {
      const indexed = withPreToolLockSnapshot(() => readActiveTaskDirectionLocks(root));
      assert.deepEqual(indexed, readActiveTaskDirectionLocks(root), label);
      assert.deepEqual(indexed.map((lock) => lock.actorId).sort(), expected, label);
    };
    writeFileSync(ledger, JSON.stringify({ workItemId: 'TASK-L-0001' }));
    await settle();
    holders([], 'no lock');
    assert.ok(existsSync(cache), 'the ledger is indexed');
    write('actor-a');
    holders(['actor-a'], 'a lock added to an indexed file is seen');
    await settle();
    holders(['actor-a'], 'indexed lock');
    const before = statSync(ledger);
    write('actor-z');
    utimesSync(ledger, before.atime, before.mtime);
    holders(['actor-z'], 'a same-size edit with a restored mtime is seen');
    write('actor-b', path.join(tasks, 'TASK-L-0002.json'));
    holders(['actor-b', 'actor-z'], 'a new ledger file is seen');
    rmSync(ledger);
    holders(['actor-b'], 'a removed ledger file is not remembered');
    await settle();
    writeFileSync(cache, 'not a cache');
    holders(['actor-b'], 'a damaged index falls back to the full read');
    writeFileSync(cache, readFileSync(cache, 'utf8').replaceAll('true]', 'false]'));
    holders(['actor-b'], 'an edited index fails its checksum');
    console.log('ok the lock index follows added, edited and removed ledger entries');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function testSiblingAgentLocks(root: string) {
  const edit = (agentId: string | undefined, file: string) => hook(root, { session_id: 's1', agent_id: agentId, tool_name: 'Edit', tool_input: { file_path: path.join(root, file), old_string: 'a', new_string: 'b' } });
  assert.equal(edit('agent-a', 'src/b.ts').status, 0, 'unbound locks keep the previous union behaviour');
  for (const [agentId, actor, task] of [['agent-a', 'actor-a', 'TASK-AG-0001'], ['agent-b', 'actor-b', 'TASK-AG-0002']]) {
    hook(root, { session_id: 's1', agent_id: agentId, ...bash(`node atm.mjs next --claim --task ${task} --actor ${actor} --json`) });
  }
  // A sibling cannot adopt an actor that already holds a lock.
  hook(root, { session_id: 's1', agent_id: 'agent-a', ...bash('node atm.mjs next --claim --actor actor-b --json') });
  const blocked = edit('agent-a', 'src/b.ts');
  assert.equal(blocked.status, 2, 'only exit code 2 stops the tool in the host');
  assert.deepEqual(blocked.result.evidence.siblingConflict.taskIds, ['TASK-AG-0002']);
  assert.equal(blocked.result.evidence.hookIdentity.actorId, 'actor-a', 'telemetry names the actor this subagent claimed as');
  assert.equal(edit('agent-c', 'src/a.ts').result.evidence.hookIdentity.actorId, 'unregistered:s1/agent-c');
  assert.equal(edit('agent-c', 'src/a.ts').status, 2, 'an unbound subagent is still not the owner');
  assert.equal(edit('agent-a', 'src/a.ts').status, 0);
  assert.equal(edit('agent-b', 'src/b.ts').status, 0);
  assert.equal(edit(undefined, 'src/b.ts').status, 0, 'the main conversation is not a subagent');
  assert.ok(existsSync(path.join(root, '.atm', 'runtime', 'agent-claim-bindings')));
  const tamper = hook(root, { tool_name: 'Edit', tool_input: { file_path: path.join(root, '.atm/runtime/agent-claim-bindings/x.json') } });
  assert.equal(tamper.result.messages[0].code, 'ATM_PROTECTED_STATE_MANUAL_EDIT_BLOCKED');
  console.log('ok subagent A cannot edit the file only subagent B claimed (exit 2)');
}

function makeFrameworkRepo(framework: string) {
  mkdirSync(path.join(framework, 'packages', 'cli', 'src'), { recursive: true });
  mkdirSync(path.join(framework, 'packages', 'core'), { recursive: true });
  writeFileSync(path.join(framework, 'package.json'), JSON.stringify({ name: 'ai-atomic-framework' }));
  writeFileSync(path.join(framework, 'atomic-registry.json'), '{}');
  writeFileSync(path.join(framework, 'packages', 'core', 'package.json'), JSON.stringify({ name: '@ai-atomic-framework/core' }));
  writeFileSync(path.join(framework, 'packages', 'cli', 'package.json'), JSON.stringify({ name: '@ai-atomic-framework/cli' }));
}

// A cached scan must answer exactly like a full one after every kind of ledger change.
async function testTaskScanCacheFollowsTheLedger() {
  const adopter = mkdtempSync(path.join(os.tmpdir(), 'atm-scan-cache-'));
  const framework = mkdtempSync(path.join(os.tmpdir(), 'atm-scan-framework-'));
  try {
    makeFrameworkRepo(framework);
    const tasks = path.join(adopter, '.atm', 'history', 'tasks');
    mkdirSync(tasks, { recursive: true });
    mkdirSync(path.join(adopter, '.atm', 'runtime'), { recursive: true });
    mkdirSync(path.join(adopter, 'docs', 'plan'), { recursive: true });
    const found = () => inferFrameworkTargetRepoFromTasks(adopter)?.taskId ?? null;
    // Entries written within the racy window are re-read; wait so the cache is really used.
    const settle = async () => { await new Promise((resolve) => setTimeout(resolve, 2100)); found(); };
    const ledger = path.join(tasks, 'TASK-C-0001.json');
    const write = (status: string) => writeFileSync(ledger, JSON.stringify({ workItemId: 'TASK-C-0001', status, target_repo: framework }));
    await settle();
    assert.equal(found(), null);
    assert.ok(existsSync(path.join(adopter, taskScanCachePath)), 'the scan is indexed');
    write('open');
    assert.equal(found(), 'TASK-C-0001', 'an added ledger entry is seen');
    await settle();
    const before = statSync(ledger);
    write('done');
    utimesSync(ledger, before.atime, before.mtime);
    assert.equal(found(), null, 'a same-size edit with a restored mtime is seen');
    write('open');
    await settle();
    rmSync(ledger);
    assert.equal(found(), null, 'a removed entry is not remembered');
    await settle();
    const deep = path.join(adopter, 'docs', 'plan', 'tasks');
    mkdirSync(deep);
    writeFileSync(path.join(deep, 'TASK-C-0002.task.md'), `---\ntask_id: TASK-C-0002\nstatus: open\ntarget_repo: ${framework}\n---\n`);
    assert.equal(found(), 'TASK-C-0002', 'a new card in a new directory is seen');
    // A target that is not a framework repo is skipped for every card naming it, never the other targets.
    for (const name of ['A-1', 'A-2']) writeFileSync(path.join(adopter, 'docs', 'plan', name + '.task.md'), '---\nstatus: open\ntarget_repo: no-such-repo\n---\n');
    assert.equal(found(), 'TASK-C-0002', 'rejected targets do not hide a later framework target');
    await settle();
    writeFileSync(path.join(adopter, taskScanCachePath), 'not a cache');
    assert.equal(found(), 'TASK-C-0002', 'a damaged cache falls back to the full scan');
    const cache = path.join(adopter, taskScanCachePath);
    writeFileSync(cache, readFileSync(cache, 'utf8').replaceAll('"open"', '"done"'));
    assert.equal(found(), 'TASK-C-0002', 'an edited cache fails its checksum');
    rmSync(deep, { recursive: true });
    assert.equal(found(), null);
    console.log('ok the task scan cache follows added, edited and removed ledger entries');
  } finally {
    rmSync(adopter, { recursive: true, force: true });
    rmSync(framework, { recursive: true, force: true });
  }
}

function testPlanningClosureStillBlockedWithLazyTargetScan(root: string) {
  const framework = mkdtempSync(path.join(os.tmpdir(), 'atm-pre-tool-framework-'));
  try {
    mkdirSync(path.join(framework, 'packages', 'cli', 'src'), { recursive: true });
    mkdirSync(path.join(framework, 'packages', 'core'), { recursive: true });
    writeFileSync(path.join(framework, 'package.json'), JSON.stringify({ name: 'ai-atomic-framework' }));
    writeFileSync(path.join(framework, 'atomic-registry.json'), '{}');
    writeFileSync(path.join(framework, 'packages', 'core', 'package.json'), JSON.stringify({ name: '@ai-atomic-framework/core' }));
    writeFileSync(path.join(framework, 'packages', 'cli', 'package.json'), JSON.stringify({ name: '@ai-atomic-framework/cli' }));
    mkdirSync(path.join(root, '.atm', 'history', 'tasks'), { recursive: true });
    writeFileSync(path.join(root, '.atm', 'history', 'tasks', 'TASK-AG-0009.json'), JSON.stringify({ workItemId: 'TASK-AG-0009', status: 'open', target_repo: framework }));
    const { result } = hook(root, { tool_name: 'Edit', tool_input: { file_path: path.join(root, 'docs/x.task.md') } });
    assert.equal(result.messages[0].code, 'ATM_INTEGRATION_PRE_TOOL_TARGET_REPO_CLOSURE_REQUIRED');
    for (const file of [path.join(framework, 'packages/core/x.ts'), path.relative(root, path.join(framework, 'packages/core/x.ts'))]) {
      const inTarget = hook(root, { tool_name: 'Edit', tool_input: { file_path: file } });
      assert.equal(inTarget.result.evidence.frameworkStatus.mode, 'cross-repo-target-required', 'target-repo critical files still infer the target');
    }
    console.log('ok planning-closure and target-repo edits still infer the framework target');
  } finally {
    rmSync(framework, { recursive: true, force: true });
  }
}

await testTaskScanCacheFollowsTheLedger();
await testLockIndexFollowsTheLedger();
const root = fixture();
try {
  testFullPathVerdicts(root);
  testSiblingAgentLocks(root);
  testPlanningClosureStillBlockedWithLazyTargetScan(root);
} finally {
  rmSync(root, { recursive: true, force: true });
}
