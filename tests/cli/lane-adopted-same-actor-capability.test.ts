import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluateLaneCapability } from '../../packages/cli/src/commands/lane-session/capability-authority.ts';
import { adoptLaneSession, mintLaneSession, readLaneSession } from '../../packages/cli/src/commands/lane-session/store.ts';
import { assertCurrentClaimOwnerForAction } from '../../packages/cli/src/commands/tasks/claim-ownership.ts';

/**
 * A lane that an actor explicitly adopted must be accepted as the executing
 * lane for that actor's own claims, even when the claim names a different lane
 * (for example one minted by an expired-lane renewal). It must never let a
 * different actor borrow that actor's claim. Generic fixture (INV-ATM-009).
 */

const repo = mkdtempSync(path.join(os.tmpdir(), 'atm-lane-adopted-same-actor-'));

function writeClaim(taskId: string, actorId: string, laneId: string): void {
  const file = path.join(repo, '.atm', 'history', 'tasks', `${taskId}.json`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({
    id: taskId,
    status: 'in_progress',
    claim: {
      actorId,
      leaseId: `lease-${taskId}`,
      claimedAt: '2026-01-01T00:00:00.000Z',
      heartbeatAt: '2026-01-01T00:00:00.000Z',
      ttlSeconds: 3600,
      files: ['src/example.ts'],
      state: 'active',
      laneSession: { laneSessionId: laneId, status: 'active', source: 'minted', exportHint: `export ATM_LANE_SESSION_ID=${JSON.stringify(laneId)}` }
    }
  }, null, 2)}\n`, 'utf8');
}

try {
  const owner = 'lane-owner-actor';
  const other = 'lane-other-actor';
  const taskId = 'WORK-ITEM-ADOPT-0001';

  // Owner lane expires; the same actor's renewal mints a replacement lane and
  // records it on the claim. The original lane was never rebound.
  const oldLane = mintLaneSession({ cwd: repo, actorId: owner, taskId, ttlMs: 1_000, timestamp: '2026-01-01T00:00:00.000Z' }).session;
  const currentClaim = {
    actorId: owner,
    leaseId: `lease-${taskId}`,
    claimedAt: '2026-01-01T00:00:00.000Z',
    heartbeatAt: '2026-01-01T00:00:00.000Z',
    ttlSeconds: 3600,
    files: ['src/example.ts'],
    state: 'active' as const,
    laneSession: { laneSessionId: oldLane.laneId, status: oldLane.status, source: 'minted', exportHint: '' }
  };
  const renewed = assertCurrentClaimOwnerForAction({ cwd: repo, taskId, actorId: owner, action: 'renew', currentClaim });
  assert.notEqual(renewed.session.laneId, oldLane.laneId, 'renewal of an expired lane mints a replacement lane');
  writeClaim(taskId, owner, renewed.session.laneId);

  // Before adoption the stale lane is not authority.
  assert.equal(evaluateLaneCapability({ cwd: repo, taskId, actorId: owner, commandClass: 'taskflow-close-write', executingLaneSessionId: oldLane.laneId }).allowed, false);

  // Explicit adoption (--confirm equivalent) of the old lane by the same actor.
  const adopted = adoptLaneSession({ cwd: repo, laneId: oldLane.laneId, actorId: owner, confirm: true });
  assert.equal(adopted.ok, true);

  const allowed = evaluateLaneCapability({ cwd: repo, taskId, actorId: owner, commandClass: 'taskflow-close-write', executingLaneSessionId: oldLane.laneId });
  assert.equal(allowed.allowed, true, allowed.reason);
  assert.equal(allowed.decisionClass, 'adopted-same-actor-lane');

  // A different actor cannot borrow the owner's claim through that lane or any other.
  const borrowed = evaluateLaneCapability({ cwd: repo, taskId, actorId: other, commandClass: 'taskflow-close-write', executingLaneSessionId: oldLane.laneId });
  assert.equal(borrowed.allowed, false);
  assert.equal(borrowed.decisionClass, 'borrowed-actor-blocked');

  // A different actor adopting the lane takes it over; the original actor string no longer matches.
  const otherAdopted = mintLaneSession({ cwd: repo, actorId: other, taskId: null, ttlMs: 60_000 }).session;
  const otherUnadopted = evaluateLaneCapability({ cwd: repo, taskId, actorId: owner, commandClass: 'taskflow-close-write', executingLaneSessionId: otherAdopted.laneId });
  assert.equal(otherUnadopted.allowed, false);
  adoptLaneSession({ cwd: repo, laneId: otherAdopted.laneId, actorId: other, confirm: true });
  const otherLaneForOwnerCard = evaluateLaneCapability({ cwd: repo, taskId, actorId: owner, commandClass: 'taskflow-close-write', executingLaneSessionId: otherAdopted.laneId });
  assert.equal(otherLaneForOwnerCard.allowed, false, 'a lane adopted by another actor is not the owner actor\'s lane');
  const otherActorOwnerCard = evaluateLaneCapability({ cwd: repo, taskId, actorId: other, commandClass: 'taskflow-close-write', executingLaneSessionId: otherAdopted.laneId });
  assert.equal(otherActorOwnerCard.allowed, false, 'adopting a lane does not grant authority over a card owned by a different actor');

  // A plain minted (never adopted) lane for the owner actor string stays blocked.
  const mintedOnly = mintLaneSession({ cwd: repo, actorId: owner, taskId: null, ttlMs: 60_000 }).session;
  assert.equal(evaluateLaneCapability({ cwd: repo, taskId, actorId: owner, commandClass: 'taskflow-close-write', executingLaneSessionId: mintedOnly.laneId }).allowed, false);

  // An expired adopted lane is not authority.
  const stale = readLaneSession(repo, oldLane.laneId);
  assert.ok(stale);
  const later = new Date(Date.parse(stale!.expiresAt) + 60_000).toISOString();
  assert.equal(evaluateLaneCapability({ cwd: repo, taskId, actorId: owner, commandClass: 'taskflow-close-write', executingLaneSessionId: oldLane.laneId, now: later }).allowed, false);

  console.log('[lane-adopted-same-actor-capability:test] ok');
} finally {
  rmSync(repo, { recursive: true, force: true });
}
