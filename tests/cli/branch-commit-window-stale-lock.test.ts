import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

function writeLock(input: { actorId: string; ownerPid: number; ageMs: number }): void {
  mkdirSync(lockPath, { recursive: true });
  writeFileSync(path.join(lockPath, 'record.json'), `${JSON.stringify({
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
}

try {
  // A dead owner is recoverable after the safety window even when the failed
  // commit left HEAD untouched, and the retrying actor need not match it.
  const exitedOwner = spawnSync(process.execPath, ['--version'], { encoding: 'utf8' });
  assert.equal(exitedOwner.status, 0);
  assert.ok(exitedOwner.pid);
  writeLock({ actorId: 'previous-writer', ownerPid: exitedOwner.pid, ageMs: branchCommitQueueStaleSelfHealMs + 1 });
  assert.equal(maybeCleanupStaleBranchCommitQueueLock({ cwd, lockPath, actorId: 'retrying-writer', currentHeadSha: headSha }), true);
  assert.equal(existsSync(lockPath), false);

  // A dead lock is not reclaimed before the safety window expires.
  writeLock({ actorId: 'previous-writer', ownerPid: -1, ageMs: branchCommitQueueStaleSelfHealMs - 1_000 });
  assert.equal(maybeCleanupStaleBranchCommitQueueLock({ cwd, lockPath, actorId: 'retrying-writer', currentHeadSha: headSha }), false);
  assert.equal(existsSync(lockPath), true);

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
  blockedWith('owner-gone', /no longer running/);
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
