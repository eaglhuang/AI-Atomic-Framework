import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inferFrameworkTargetRepoFromTasks } from '../../packages/cli/src/commands/framework-development/closure-packet-schema/implementation.ts';
import { taskScanCachePath } from '../../packages/cli/src/commands/framework-development/task-scan-cache.ts';
import { classifyFastPathPreTool } from '../../packages/cli/src/commands/integration-hooks/pre-tool-fast-path.ts';
import { describeRestrictedExecutionAdapterCapability, evaluateRestrictedExecution } from '../../packages/core/src/team-agents/restricted-execution-gateway.ts';
import { renderOnefileFastPreToolRuntime } from '../../scripts/onefile-fast-pre-tool-runtime.ts';

// The pre-tool fast path must never let through what the full check would stop,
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

const lookOnly = [
  'git status', 'git status --short', 'git log --oneline -5', 'git log --format=%H -n 3', 'git diff --stat HEAD~1',
  'git diff -- packages/cli/src/atm.ts', 'git show HEAD:package.json', 'ls -la packages', 'cat README.md', 'head -n 20 a.txt', 'tail -5 a.txt', 'wc -l a.txt', 'pwd'
];
const notLookOnly = [
  'git diff --output=x', 'git diff --out=x', 'git log --output x', 'git diff --ext-diff', 'git show --textconv HEAD', 'git -c core.pager=x log', 'git -C .. status',
  'git add -A', 'git commit -m x', 'git push', 'git reset --hard', 'git checkout -- a', 'git stash', 'git branch -D x', 'git fetch',
  'cat a > b', 'cat a >> b', 'cat a | tee b', 'ls; rm -rf .', 'ls && rm x', 'ls || rm x', 'ls & rm x', 'cat $(rm x)', 'cat `rm x`', 'cat "$F"', "cat 'a'", 'cat <(rm x)',
  'ls\nrm x', 'ls *', 'cat a\\ b', 'ls {a,b}', 'FOO=1 ls', './ls', 'sed -i s/a/b/ f', 'find . -delete', 'rm x', 'node x.js', 'sudo ls', 'tail -f a', 'LS'
];

function testClassifier() {
  for (const command of lookOnly) assert.equal(classifyFastPathPreTool(bash(command)), 'look-only-command', command);
  for (const command of notLookOnly) assert.equal(classifyFastPathPreTool(bash(command)), null, command);
  assert.equal(classifyFastPathPreTool({ tool_name: 'Read', tool_input: { file_path: 'a' } }), 'read-only-tool');
  for (const payload of [
    null, {}, { tool_name: 'Edit', tool_input: { file_path: 'a' } }, { tool_name: 'Read', tool_input: { command: 'git add -A' } },
    { tool_name: 'SomeNewTool' }, { tool_name: 'Bash', tool_input: {} }, { tool_name: 'Bash', command: 'ls', tool_input: { command: 'rm x' } }
  ]) assert.equal(classifyFastPathPreTool(payload), null, JSON.stringify(payload));
  // The launcher embeds the function source, so it must stay self-contained.
  const embedded = new Function(`${renderOnefileFastPreToolRuntime()}\nreturn classifyFastPathPreTool;`)() as typeof classifyFastPathPreTool;
  for (const command of [...lookOnly, ...notLookOnly]) assert.equal(embedded(bash(command)), classifyFastPathPreTool(bash(command)), command);
  // The launcher skips the restricted-execution gateway, so nothing it accepts may be something the gateway denies.
  const adapterCapability = describeRestrictedExecutionAdapterCapability('claude-code');
  for (const command of lookOnly) {
    const [executable, ...argv] = command.split(' ');
    assert.notEqual(evaluateRestrictedExecution({ actor: 'claude-code', executionClass: 'editor-pre-tool', executable, argv, cwd: repoRoot, adapterCapability }).decision, 'deny', command);
  }
  console.log(`ok classifier accepts ${lookOnly.length} look-only forms and sends ${notLookOnly.length} bypass attempts to the full check`);
}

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
  for (const command of lookOnly.slice(0, 3)) {
    const { status, result } = hook(root, bash(command));
    assert.equal(status, 0, command);
    assert.equal(result.evidence.fastPath, 'look-only-command', command);
  }
  for (const command of ['git status; git add -A', 'ls && git push']) {
    const { status, result } = hook(root, bash(command));
    assert.notEqual(status, 0, command);
    assert.equal(result.messages[0].code, 'ATM_RAW_GIT_MUTATION_BLOCKED', command);
  }
  console.log('ok chained raw git stays blocked behind a look-only prefix');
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
    const inTarget = hook(root, { tool_name: 'Edit', tool_input: { file_path: path.join(framework, 'packages/core/x.ts') } });
    assert.equal(inTarget.result.evidence.frameworkStatus.mode, 'cross-repo-target-required', 'target-repo critical files still infer the target');
    console.log('ok planning-closure and target-repo edits still infer the framework target');
  } finally {
    rmSync(framework, { recursive: true, force: true });
  }
}

testClassifier();
await testTaskScanCacheFollowsTheLedger();
const root = fixture();
try {
  testFullPathVerdicts(root);
  testSiblingAgentLocks(root);
  testPlanningClosureStillBlockedWithLazyTargetScan(root);
} finally {
  rmSync(root, { recursive: true, force: true });
}
