import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

import { runTasks } from '../../packages/cli/src/commands/tasks.ts';
import { recordCommandTiming, timedCommandName } from '../../packages/cli/src/telemetry/command-timing.ts';

// `tasks audit --changed-only` checks only what the session changed, never
// replaces the full snapshot, and falls back to the full audit when unsure.
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'atm-tasks-audit-changed-'));
const transcriptDir = mkdtempSync(path.join(os.tmpdir(), 'atm-tasks-audit-transcript-'));
const write = (relativePath: string, text: string) => {
  mkdirSync(path.dirname(path.join(tempRoot, relativePath)), { recursive: true });
  writeFileSync(path.join(tempRoot, relativePath), text, 'utf8');
};
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd: tempRoot, stdio: 'ignore' });
const taskPath = (taskId: string) => `.atm/history/tasks/${taskId}.json`;
const snapshotPath = path.join(tempRoot, '.atm/runtime/tasks-audit-last.json');
const transcript = path.join(transcriptDir, 'session.jsonl');
const audit = async (...args: string[]) => (await runTasks(['audit', '--cwd', tempRoot, '--json', ...args])) as any;
const changedOnly = () => audit('--changed-only', '--transcript', transcript);

try {
  write('.gitignore', '.atm/runtime/\n');
  write(taskPath('TASK-A'), `${JSON.stringify({ workItemId: 'TASK-A', status: 'planned' })}\n`);
  write(taskPath('TASK-B'), '{ broken before the session\n');
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'seed');
  // Session starts after the seed commit; git timestamps have one-second resolution.
  await new Promise((resolve) => setTimeout(resolve, 2100));
  writeFileSync(transcript, `${JSON.stringify({ type: 'user', timestamp: new Date(Date.now() - 1000).toISOString() })}\n`, 'utf8');

  const quiet = await changedOnly();
  assert.equal(quiet.ok, true, 'nothing changed, so the untouched broken task is not read');
  assert.equal(quiet.evidence.scope.mode, 'changed');
  assert.equal(quiet.evidence.scope.changedFileCount, 0);
  assert.equal(quiet.evidence.report.inspectedTaskCount, 0);
  assert.equal(quiet.evidence.scope.fullAuditOverdue, true);
  assert.match(quiet.messages[0].text, /FULL AUDIT OVERDUE: there is no record/);
  assert.equal(existsSync(snapshotPath), false, 'a changed-only run writes no snapshot');

  const before = await audit();
  assert.equal(before.ok, false, 'the full audit still sees the broken task');
  assert.equal(before.evidence.scope, undefined, 'full mode output carries no scope block');
  const snapshot = readFileSync(snapshotPath, 'utf8');
  assert.equal((await changedOnly()).evidence.scope.fullAuditOverdue, false);

  // Break one file: caught while uncommitted, and still caught once committed.
  write(taskPath('TASK-A'), '{ broken in this session\n');
  for (const committed of [false, true]) {
    if (committed) git('commit', '-q', '-am', 'break');
    const caught = await changedOnly();
    assert.equal(caught.ok, false);
    assert.deepEqual(caught.evidence.report.findings.map((entry: any) => entry.taskId), ['TASK-A']);
  }
  assert.equal(readFileSync(snapshotPath, 'utf8'), snapshot, 'the full snapshot is untouched');

  // Deleting a transition event re-checks the ledger entry that owns it.
  write('.atm/history/task-events/TASK-B/event.json', '{}\n');
  assert.ok((await changedOnly()).evidence.report.findings.some((entry: any) => entry.taskId === 'TASK-B'));

  const unknown = await audit('--changed-only', '--transcript', path.join(transcriptDir, 'missing.jsonl'));
  assert.equal(unknown.evidence.scope.mode, 'full');
  assert.match(unknown.evidence.scope.fallbackReason, /unreadable/);
  assert.equal(unknown.evidence.report.inspectedTaskCount, 2);

  write('.atm/config.json', '{}\n');
  assert.match((await changedOnly()).evidence.scope.fallbackReason, /config\.json changed/);

  assert.equal(timedCommandName('tasks', ['audit', '--json']), 'tasks audit');
  assert.equal(timedCommandName('tasks', ['claim', '--task', 'X']), 'tasks claim');
  assert.equal(timedCommandName('doctor', []), null);
  recordCommandTiming(tempRoot, 'next', ['--claim'], 1.23456);
  const line = JSON.parse(readFileSync(path.join(tempRoot, '.atm/runtime/telemetry/command-timing.jsonl'), 'utf8').trim());
  assert.deepEqual(Object.keys(line), ['at', 'command', 'seconds']);
  assert.equal(line.seconds, 1.235);

  console.log('tasks audit changed-only: ok');
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
  rmSync(transcriptDir, { recursive: true, force: true });
}
