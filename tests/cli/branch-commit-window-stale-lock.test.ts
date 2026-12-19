import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  branchCommitQueueStaleSelfHealMs,
  maybeCleanupStaleBranchCommitQueueLock,
  withBranchCommitQueueLock
} from '../../packages/cli/src/commands/git-governance/implementation/branch-commit-window.ts';

const cwd = mkdtempSync(path.join(tmpdir(), 'atm-branch-queue-stale-lock-'));
const lockPath = path.join(cwd, '.atm', 'runtime', 'locks', 'git-commit-queue-refs-heads-main.lock');
const headSha = 'a'.repeat(40);
const auditPath = path.join(cwd, '.atm', 'runtime', 'locks', 'branch-commit-queue-stale-cleanup.jsonl');

// ageMs sets both createdAt and the record file mtime, so the lock's idle time
// (last activity) equals its age in these fixtures.
function writeLock(input: { actorId: string; ownerPid: number; ageMs: number }): void {
  mkdirSync(lockPath, { recursive: true });
  const recordPath = path.join(lockPath, 'record.json');
  writeFileSync(recordPath, `${JSON.stringify({
    schemaId: 'atm.branchCommitQueueLock.v1',
    specVersion: '0.1.0',
    actorId: input.actorId,
    taskId: null,
    sessionId: null,
    branchRef: 'refs/heads/main',
    branchName: 'main',
    headShaAtAcquire: headSha,
    ownerPid: input.ownerPid,
    createdAt: new Date(Date.now() - input.ageMs).toISOString()
  })}\n`, 'utf8');
  const past = new Date(Date.now() - input.ageMs);
  utimesSync(recordPath, past, past);
}

try {
  // Reclaim requires BOTH an owner that is not alive (dead or unknown PID) AND more than 24h of idleness.
  const exitedOwner = spawnSync(process.execPath, ['--version'], { encoding: 'utf8' });
  assert.equal(exitedOwner.status, 0);
  assert.ok(exitedOwner.pid);
  assert.equal(branchCommitQueueStaleSelfHealMs, 24 * 60 * 60 * 1000);

  // Both conditions hold: reclaimed, and an audit record is written.
  writeLock({ actorId: 'previous-writer', ownerPid: exitedOwner.pid, ageMs: branchCommitQueueStaleSelfHealMs + 1 });
  assert.equal(maybeCleanupStaleBranchCommitQueueLock({ cwd, lockPath, actorId: 'retrying-writer', currentHeadSha: headSha }), true);
  assert.equal(existsSync(lockPath), false);
  assert.ok(existsSync(auditPath), 'reclaim must leave an audit record');
  const audit = JSON.parse(readFileSync(auditPath, 'utf8').trim().split('\n').pop() as string);
  assert.equal(audit.schemaId, 'atm.branchCommitQueueStaleCleanup.v1');
  assert.equal(audit.reason, 'ATM_BRANCH_COMMIT_QUEUE_STALE_SELF_HEALED');
  assert.equal(audit.ownerAlive, false);
  assert.ok(audit.idleMs > branchCommitQueueStaleSelfHealMs);

  // Owner confirmed dead but idle under 24h: not reclaimed.
  writeLock({ actorId: 'previous-writer', ownerPid: exitedOwner.pid, ageMs: branchCommitQueueStaleSelfHealMs - 1_000 });
  assert.equal(maybeCleanupStaleBranchCommitQueueLock({ cwd, lockPath, actorId: 'retrying-writer', currentHeadSha: headSha }), false);
  assert.equal(existsSync(lockPath), true);

  // Idle over 24h but owner PID still running: not reclaimed.
  writeLock({ actorId: 'previous-writer', ownerPid: process.pid, ageMs: branchCommitQueueStaleSelfHealMs * 2 });
  assert.equal(maybeCleanupStaleBranchCommitQueueLock({ cwd, lockPath, actorId: 'retrying-writer', currentHeadSha: headSha }), false);
  assert.equal(existsSync(lockPath), true);

  // Owner PID unknown and idle under 24h: not reclaimed.
  writeLock({ actorId: 'previous-writer', ownerPid: -1, ageMs: branchCommitQueueStaleSelfHealMs - 1_000 });
  assert.equal(maybeCleanupStaleBranchCommitQueueLock({ cwd, lockPath, actorId: 'retrying-writer', currentHeadSha: headSha }), false);
  assert.equal(existsSync(lockPath), true);
  rmSync(lockPath, { recursive: true, force: true });

  // Owner PID unknown and idle over 24h: reclaimed, with an audit record (ownerAlive null).
  writeLock({ actorId: 'previous-writer', ownerPid: -1, ageMs: branchCommitQueueStaleSelfHealMs + 1 });
  assert.equal(maybeCleanupStaleBranchCommitQueueLock({ cwd, lockPath, actorId: 'retrying-writer', currentHeadSha: headSha }), true);
  assert.equal(existsSync(lockPath), false);
  const unknownAudit = JSON.parse(readFileSync(auditPath, 'utf8').trim().split('\n').pop() as string);
  assert.equal(unknownAudit.schemaId, 'atm.branchCommitQueueStaleCleanup.v1');
  assert.equal(unknownAudit.ownerAlive, null);
  assert.ok(unknownAudit.idleMs > branchCommitQueueStaleSelfHealMs);

  // A new lock holds a complete record and no temporary file.
  rmSync(lockPath, { recursive: true, force: true });
  const acquire = () => withBranchCommitQueueLock(
    { cwd, branchRef: 'refs/heads/main', branchName: 'main', actorId: 'retrying-writer', taskId: null, headShaAtAcquire: headSha, timeoutMs: 50 },
    () => {
      assert.deepEqual(readdirSync(lockPath), ['record.json']);
      assert.equal(JSON.parse(readFileSync(path.join(lockPath, 'record.json'), 'utf8')).ownerPid, process.pid);
    }
  );
  acquire();
  assert.equal(existsSync(lockPath), false);

  // Each blocked case names its own cause and leaves the lock in place.
  const blockedWith = (lockState: string, message: RegExp) => {
    assert.throws(acquire, (error: any) => {
      assert.equal(error.code, 'ATM_GIT_COMMIT_BRANCH_QUEUE_BUSY');
      assert.equal(error.details.lockState, lockState);
      assert.match(error.message, message);
      return true;
    });
    assert.equal(existsSync(lockPath), true);
    rmSync(lockPath, { recursive: true, force: true });
  };
  writeLock({ actorId: 'previous-writer', ownerPid: exitedOwner.pid, ageMs: 60_000 });
  blockedWith('owner-gone', /not running or its PID is unknown/);
  writeLock({ actorId: 'previous-writer', ownerPid: process.pid, ageMs: branchCommitQueueStaleSelfHealMs * 2 });
  blockedWith('owner-running', /already finalizing main/);
  mkdirSync(lockPath, { recursive: true });
  blockedWith('record-unreadable', /missing or unreadable record/);
  mkdirSync(lockPath, { recursive: true });
  writeFileSync(path.join(lockPath, 'record.json'), '{"schemaId":"atm.bran', 'utf8');
  blockedWith('record-unreadable', /missing or unreadable record/);

  console.log('branch-commit-window-stale-lock.test.ts passed');
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
