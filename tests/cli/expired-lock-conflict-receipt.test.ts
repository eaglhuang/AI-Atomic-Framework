import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLocalGovernanceAdapter } from '../../packages/plugin-governance-local/src/index.ts';

const repo = mkdtempSync(path.join(os.tmpdir(), 'atm-expired-lock-'));
try {
  const lockDir = path.join(repo, '.atm', 'runtime', 'locks');
  mkdirSync(lockDir, { recursive: true });
  const lockPath = path.join(lockDir, 'TASK-X-0001.lock.json');
  const base = Date.parse('2026-12-12T00:00:00.000Z');
  const record = {
    workItemId: 'TASK-X-0001', lockedBy: 'foreign-actor', actorId: 'foreign-actor',
    heartbeatAt: new Date(base).toISOString(), ttlSeconds: 1800, files: ['a.txt']
  };
  writeFileSync(lockPath, JSON.stringify(record), 'utf8');
  const before = readFileSync(lockPath, 'utf8');
  const item = { workItemId: 'TASK-X-0001', title: 't', status: 'planned' } as never;

  const attempt = (nowMs: number) => {
    const adapter = createLocalGovernanceAdapter({ repositoryRoot: repo, now: () => new Date(nowMs).toISOString() } as never);
    try { adapter.stores.lockStore.acquireLock(item, ['a.txt'], 'new-actor'); return null; }
    catch (error) { return error as Error & { code?: string; details?: Record<string, any> }; }
  };

  const live = attempt(base + 10 * 60_000);
  assert.equal(live?.code, 'ATM_LOCK_CONFLICT');
  assert.equal(live?.details?.leaseState, 'live');

  const expired = attempt(base + 31 * 60_000);
  assert.equal(expired?.code, 'ATM_LOCK_CONFLICT');
  assert.equal(expired?.details?.leaseState, 'expired', 'an expired foreign lock must be reported as expired, not as an active occupation');
  assert.match(String(expired?.message), /expired/i);
  assert.equal(expired?.details?.expiredReceipt?.lockedBy, 'foreign-actor');
  assert.match(String(expired?.details?.expiredReceipt?.requiredNextStep), /release|repair-claim/);
  assert.equal(readFileSync(lockPath, 'utf8'), before, 'an expired foreign lock must never be silently deleted or rewritten');
  console.log('expired-lock-conflict-receipt: ok');
} finally {
  rmSync(repo, { recursive: true, force: true });
}
