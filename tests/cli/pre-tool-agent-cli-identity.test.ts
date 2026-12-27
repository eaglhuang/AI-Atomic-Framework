import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { announceAgentInvocation } from '../../packages/cli/src/commands/integration-hooks/agent-lock-ownership.ts';

// Two subagents of one conversation share a branch. Each command is first shown
// to the pre-tool hook (with its agent_id), then run by the real CLI.

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const atmEntry = pathToFileURL(path.join(repoRoot, 'packages/cli/src/atm.ts')).href;
const root = mkdtempSync(path.join(os.tmpdir(), 'atm-agent-cli-'));
const cwd = path.join(root, 'shop');
const env = { ...process.env, ATM_HOOK_NO_STDIN: '', ATM_ACTOR_ID: '', ATM_COMMIT_ACTOR_ID: '', AGENT_IDENTITY: '', CLAUDE_CODE_SESSION_ID: 's1' };

function run(args: string[], input?: string) {
  const script = `const { runCli } = await import(${JSON.stringify(atmEntry)});
process.chdir(${JSON.stringify(cwd)});
process.exitCode = await runCli(${JSON.stringify(args)});`;
  const child = spawnSync(process.execPath, ['--strip-types', '--no-warnings', '--input-type=module', '-e', script], {
    cwd: repoRoot, input: input ?? '', encoding: 'utf8', env, timeout: 300_000, maxBuffer: 64 * 1024 * 1024
  });
  return { status: child.status ?? -1, json: JSON.parse(child.stdout || child.stderr) as Record<string, any> };
}
const hook = (agentId: string | undefined, payload: Record<string, unknown>) =>
  run(['integration', 'hook', 'pre-tool', '--editor', 'claude-code', '--cwd', cwd, '--json'], JSON.stringify({ session_id: 's1', agent_id: agentId, ...payload }));
const passes = (result: ReturnType<typeof run>) => assert.notEqual(result.status, 2, JSON.stringify(result.json.messages));
const shell = (agentId: string | undefined, args: string[]) =>
  hook(agentId, { tool_name: 'Bash', tool_input: { command: `node atm.mjs ${args.map((arg) => (/\s/.test(arg) ? JSON.stringify(arg) : arg)).join(' ')}` } });
const edit = (agentId: string, file: string) =>
  hook(agentId, { tool_name: 'Edit', tool_input: { file_path: path.join(cwd, file), old_string: 'a', new_string: 'b' } });
const atm = (args: string[]) => run([...args, '--json']);
const git = (args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const telemetryAgents = (command: string) => {
  const directory = path.join(cwd, '.atm', 'runtime', 'telemetry', 'gate-events');
  return readdirSync(directory, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.jsonl'))
    .flatMap((name) => readFileSync(path.join(directory, name), 'utf8').trim().split('\n').map((line) => JSON.parse(line)))
    .filter((event) => event.command === command).map((event) => event.agentId);
};

try {
  mkdirSync(cwd);
  spawnSync('git', ['init', '-q'], { cwd });
  git(['config', 'user.name', 'Shop']);
  git(['config', 'user.email', 'shop@example.com']);
  writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ name: 'shop' }));
  assert.equal(atm(['bootstrap', '--cwd', cwd]).status, 0);
  git(['add', '-A']);
  git(['commit', '-qm', 'init', '--no-verify']);

  const agents = [
    { agentId: 'agent-a', actor: 'alice', task: 'TASK-SHOP-0001', file: 'src/a.js', lane: '' },
    { agentId: 'agent-b', actor: 'bob', task: 'TASK-SHOP-0002', file: 'src/b.js', lane: '' }
  ];
  for (const agent of agents) {
    const open = atm(['taskflow', 'open', '--write', '--actor', agent.actor, '--title', `Change ${agent.file}`,
      '--goal', `Change ${agent.file}.`, '--scope-path', agent.file, '--validator', 'node -e 0']);
    assert.equal(open.status, 0, JSON.stringify(open.json.messages));
    atm(['identity', 'set', '--actor', agent.actor, '--git-name', agent.actor, '--git-email', `${agent.actor}@example.com`]);
  }
  git(['add', '-A']);
  git(['commit', '-qm', 'cards', '--no-verify']);
  for (const agent of agents) {
    const args = ['next', '--claim', '--actor', agent.actor, '--task', agent.task, '--auto-intent'];
    const seen = shell(agent.agentId, args);
    assert.notEqual(seen.status, 2, JSON.stringify(seen.json.messages));
    const claim = atm(args);
    assert.equal(claim.status, 0, JSON.stringify(claim.json.messages));
    agent.lane = claim.json.evidence.nextAction.playbook.closePreview.writeCommand.match(/--lane-session (\S+)/)[1];
  }
  assert.ok(telemetryAgents('next').includes('agent-b'), 'the CLI knows which subagent claimed');
  const [a, b] = agents;
  const commitArgs = (agent: typeof a, actor = agent.actor) =>
    ['git', 'commit', '--actor', actor, '--task', agent.task, '--message', `change ${agent.file}`, '--auto-stage', '--lane-session', agent.lane];

  assert.equal(edit('agent-b', a.file).status, 2, 'B cannot edit the file A locked');
  assert.equal(edit('agent-a', a.file).status, 0);
  assert.equal(shell('agent-b', commitArgs(a)).status, 2, 'B cannot commit as A');

  mkdirSync(path.join(cwd, 'src'));
  writeFileSync(path.join(cwd, a.file), 'export const a = 1;\n');
  writeFileSync(path.join(cwd, b.file), 'export const b = 1;\n');
  passes(shell('agent-b', commitArgs(b)));
  const own = atm(commitArgs(b));
  assert.equal(own.status, 0, JSON.stringify(own.json.messages));
  assert.doesNotMatch(git(['show', '--name-only', '--format=', 'HEAD']), /src\/a\.js/, "B's commit leaves A's file out");

  // Second line of defence: a note that reaches the CLI naming B while it acts as A.
  announceAgentInvocation(cwd, { sessionId: 's1', agentId: 'agent-b' }, [a.actor]);
  const before = git(['rev-parse', 'HEAD']);
  const impersonated = atm(commitArgs(a));
  assert.notEqual(impersonated.status, 0);
  assert.equal(impersonated.json.messages[0].code, 'ATM_TOOL_SCOPE_DRIFT_BLOCKED', JSON.stringify(impersonated.json.messages));
  assert.equal(git(['rev-parse', 'HEAD']), before);

  passes(shell('agent-a', commitArgs(a)));
  const ownerCommit = atm(commitArgs(a));
  assert.equal(ownerCommit.status, 0, JSON.stringify(ownerCommit.json.messages));
  assert.match(git(['show', '--name-only', '--format=', 'HEAD']), /src\/a\.js/);
  assert.ok(telemetryAgents('git').includes('agent-a'));

  // The main conversation carries no agent_id: it withdraws the note and is not restricted.
  passes(shell(undefined, commitArgs(b)));
  writeFileSync(path.join(cwd, b.file), 'export const b = 2;\n');
  const main = atm(commitArgs(b));
  assert.equal(main.status, 0, JSON.stringify(main.json.messages));
  assert.equal(git(['status', '--porcelain', '--untracked-files=all', '--', '.atm/runtime']), '', 'hook notes and the scan index stay out of git');
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log('ok: two subagents of one conversation stay apart across hook and CLI');
