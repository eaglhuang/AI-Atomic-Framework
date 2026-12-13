import { randomBytes } from 'node:crypto';
import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isLeaseExpired, isPidAlive, leaseExpiresAtIso } from '../../../../core/src/broker/lease-liveness.ts';

/**
 * Cross-process named resource lock.  State lives in
 * `.atm/runtime/resource-locks/<name>.json`; waiters hold one ticket file per
 * actor in `<name>.queue/` so queue edits never race on a shared JSON file
 * (INV-ATM-008: a busy lock answers with a ticket, never a bare refusal).
 */
export const RESOURCE_LOCK_SCHEMA_ID = 'atm.resourceLock.v1';
export const DEFAULT_TTL_SECONDS = 600;
const TICKET_TTL_SECONDS = 120;
const GUARD_STALE_MS = 10_000;

export type ResourceLockRecord = {
  schemaId: typeof RESOURCE_LOCK_SCHEMA_ID; name: string; token: string; ownerActorId: string; pid: number; host: string;
  startedAt: string; heartbeatAt: string; ttlSeconds: number;
};
export type QueueTicket = { actorId: string; pid: number; enqueuedAt: string; heartbeatAt: string; position?: number };
export type StaleReason = 'ttl-expired' | 'owner-pid-dead-and-heartbeat-expired';
export type AcquireOutcome =
  | { status: 'acquired' | 'already-held'; record: ResourceLockRecord; takeover: StaleReason | null }
  | { status: 'queued'; owner: ResourceLockRecord; ticket: QueueTicket; position: number; estimatedWaitSeconds: number };

export function normalizeLockName(name: string): string {
  const normalized = name.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[.-]+/, '');
  if (!normalized) throw new Error('resource lock name must contain at least one alphanumeric character');
  return normalized;
}

export function lockPaths(cwd: string, name: string) {
  const dir = path.resolve(cwd, '.atm', 'runtime', 'resource-locks');
  const safe = normalizeLockName(name);
  return { dir, safe, file: path.join(dir, `${safe}.json`), queueDir: path.join(dir, `${safe}.queue`), guard: path.join(dir, `${safe}.takeover`), audit: path.join(dir, 'stale-takeover.jsonl') };
}

const nowIso = () => new Date().toISOString();

/** Windows can briefly hold files (AV, indexers); retry the short transient codes. */
export function withFsRetry<T>(action: () => T, attempts = 6): T {
  for (let attempt = 1; ; attempt += 1) {
    try { return action(); } catch (error) {
      const code = (error as { code?: string })?.code;
      if (attempt >= attempts || !['EBUSY', 'EPERM', 'EACCES'].includes(code ?? '')) throw error;
      const until = Date.now() + 25 * attempt;
      while (Date.now() < until) { /* short synchronous backoff */ }
    }
  }
}

function readJson<T>(file: string): T | null {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch { return null; }
}

export function readLock(cwd: string, name: string): ResourceLockRecord | null {
  const record = readJson<ResourceLockRecord>(lockPaths(cwd, name).file);
  return record && record.schemaId === RESOURCE_LOCK_SCHEMA_ID ? record : null;
}

export function staleReason(record: ResourceLockRecord, now = nowIso()): StaleReason | null {
  const expired = isLeaseExpired(leaseExpiresAtIso(record.heartbeatAt, record.ttlSeconds), now);
  if (!expired) return null;
  if (record.host === os.hostname() && isPidAlive(record.pid) === false) return 'owner-pid-dead-and-heartbeat-expired';
  // Expired heartbeat with a live (or unverifiable) owner means a hung owner: TTL is the contract.
  return 'ttl-expired';
}

function listTickets(cwd: string, name: string): QueueTicket[] {
  const { queueDir } = lockPaths(cwd, name);
  let files: string[] = [];
  try { files = readdirSync(queueDir); } catch { return []; }
  const live: QueueTicket[] = [];
  for (const file of files) {
    const ticket = readJson<QueueTicket>(path.join(queueDir, file));
    const expired = !ticket || isLeaseExpired(leaseExpiresAtIso(ticket.heartbeatAt, TICKET_TTL_SECONDS), nowIso());
    if (expired) { try { rmSync(path.join(queueDir, file), { force: true }); } catch { /* best effort */ } continue; }
    live.push(ticket);
  }
  return live.sort((a, b) => a.enqueuedAt.localeCompare(b.enqueuedAt) || a.actorId.localeCompare(b.actorId)).map((ticket, index) => ({ ...ticket, position: index + 1 }));
}

export function queueSnapshot(cwd: string, name: string) { return listTickets(cwd, name); }

function enqueue(cwd: string, name: string, actorId: string): QueueTicket {
  const { queueDir } = lockPaths(cwd, name);
  mkdirSync(queueDir, { recursive: true });
  const file = path.join(queueDir, `${normalizeLockName(actorId)}.json`);
  const previous = readJson<QueueTicket>(file);
  const ticket: QueueTicket = { actorId, pid: process.pid, enqueuedAt: previous?.enqueuedAt ?? nowIso(), heartbeatAt: nowIso() };
  writeFileSync(file, JSON.stringify(ticket), 'utf8');
  return ticket;
}

function dequeue(cwd: string, name: string, actorId: string) {
  try { rmSync(path.join(lockPaths(cwd, name).queueDir, `${normalizeLockName(actorId)}.json`), { force: true }); } catch { /* best effort */ }
}

function createRecord(name: string, actorId: string, ttlSeconds: number): ResourceLockRecord {
  const at = nowIso();
  return { schemaId: RESOURCE_LOCK_SCHEMA_ID, name: normalizeLockName(name), token: randomBytes(8).toString('hex'), ownerActorId: actorId, pid: process.pid, host: os.hostname(), startedAt: at, heartbeatAt: at, ttlSeconds };
}

function tryCreate(file: string, record: ResourceLockRecord): boolean {
  try { writeFileSync(file, JSON.stringify(record, null, 2), { encoding: 'utf8', flag: 'wx' }); return true; } catch (error) {
    if ((error as { code?: string })?.code === 'EEXIST') return false;
    throw error;
  }
}

/** Serializes stale takeover so two racers cannot delete each other's fresh lock. */
function withTakeoverGuard<T>(guard: string, action: () => T): T | null {
  try {
    if (Date.now() - statSync(guard).mtimeMs > GUARD_STALE_MS) rmSync(guard, { force: true });
  } catch { /* no guard present */ }
  let fd: number;
  try { fd = openSync(guard, 'wx'); } catch { return null; }
  try { return action(); } finally { closeSync(fd); try { withFsRetry(() => rmSync(guard, { force: true })); } catch { /* best effort */ } }
}

export function acquireLock(cwd: string, name: string, actorId: string, ttlSeconds = DEFAULT_TTL_SECONDS): AcquireOutcome {
  const paths = lockPaths(cwd, name);
  mkdirSync(paths.dir, { recursive: true });
  let takeover: StaleReason | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = readLock(cwd, name);
    if (current) {
      const reason = staleReason(current);
      if (!reason) {
        if (current.ownerActorId === actorId) return { status: 'already-held', record: current, takeover: null };
        return queued(cwd, name, actorId, current);
      }
      const removed = withTakeoverGuard(paths.guard, () => {
        const again = readLock(cwd, name);
        if (!again || again.token !== current.token) return false;
        appendFileSync(paths.audit, `${JSON.stringify({ schemaId: 'atm.resourceLockStaleTakeover.v1', takenOverAt: nowIso(), name: paths.safe, newActorId: actorId, reason, previous: current })}\n`, 'utf8');
        withFsRetry(() => rmSync(paths.file, { force: true }));
        return true;
      });
      if (removed === null) continue;
      if (removed) takeover = reason;
    }
    const waiting = listTickets(cwd, name).filter((ticket) => ticket.actorId !== actorId);
    const mine = readJson<QueueTicket>(path.join(paths.queueDir, `${normalizeLockName(actorId)}.json`));
    // Fair queue: a ticket that was enqueued earlier than ours goes first.
    // Same order as listTickets: enqueuedAt, then actorId, so same-millisecond tickets tie-break deterministically.
    const mineAt = mine?.enqueuedAt ?? nowIso();
    const precedesMine = (ticket: QueueTicket) => ticket.enqueuedAt < mineAt || (ticket.enqueuedAt === mineAt && ticket.actorId.localeCompare(actorId) < 0);
    if (waiting.some(precedesMine)) return queued(cwd, name, actorId, current ?? createRecord(name, 'queue-head', ttlSeconds));
    const record = createRecord(name, actorId, ttlSeconds);
    if (tryCreate(paths.file, record)) { dequeue(cwd, name, actorId); return { status: 'acquired', record, takeover }; }
  }
  const owner = readLock(cwd, name);
  if (owner) return queued(cwd, name, actorId, owner);
  throw new Error(`resource lock ${paths.safe} could not be acquired after retries`);
}

function queued(cwd: string, name: string, actorId: string, owner: ResourceLockRecord): AcquireOutcome {
  const ticket = enqueue(cwd, name, actorId);
  const position = listTickets(cwd, name).find((entry) => entry.actorId === actorId)?.position ?? 1;
  const ownerRemaining = Math.max(0, Math.ceil((Date.parse(leaseExpiresAtIso(owner.heartbeatAt, owner.ttlSeconds)) - Date.now()) / 1000));
  // Upper bound: owner may use its whole remaining TTL, every earlier waiter a full TTL.
  return { status: 'queued', owner, ticket, position, estimatedWaitSeconds: ownerRemaining + (position - 1) * owner.ttlSeconds };
}

/** Refreshes heartbeat; returns false when the lock is no longer ours (taken over or released). */
export function heartbeatLock(cwd: string, name: string, token: string): boolean {
  const paths = lockPaths(cwd, name);
  const current = readLock(cwd, name);
  if (!current || current.token !== token) return false;
  const tmp = `${paths.file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...current, heartbeatAt: nowIso() }, null, 2), 'utf8');
  withFsRetry(() => renameSync(tmp, paths.file));
  return true;
}

export function releaseLock(cwd: string, name: string, actorId: string, options: { token?: string; force?: boolean } = {}): { released: boolean; reason: string; record: ResourceLockRecord | null } {
  const current = readLock(cwd, name);
  if (!current) return { released: false, reason: 'not-held', record: null };
  const owned = options.token ? current.token === options.token : current.ownerActorId === actorId;
  if (!owned && !options.force) return { released: false, reason: 'owned-by-other-actor', record: current };
  withFsRetry(() => rmSync(lockPaths(cwd, name).file, { force: true }));
  return { released: true, reason: options.force && !owned ? 'forced' : 'released', record: current };
}

export function statusLock(cwd: string, name: string) {
  const record = readLock(cwd, name);
  const stale = record ? staleReason(record) : null;
  return { name: normalizeLockName(name), held: record !== null && stale === null, stale, record, queue: listTickets(cwd, name) };
}
