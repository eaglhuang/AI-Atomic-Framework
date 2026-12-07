/**
 * Shared lease math: TTL expiry and PID liveness.
 *
 * Single implementation consumed by the runner-sync steward queue, the branch
 * commit queue, and the cross-process resource lock.
 */

export function leaseExpiresAtIso(heartbeatAt: string, ttlSeconds: number): string {
  return new Date(Date.parse(heartbeatAt) + ttlSeconds * 1000).toISOString();
}

export function isLeaseExpired(expiresAt: string, now: string): boolean {
  const expiresMs = Date.parse(expiresAt);
  const nowMs = Date.parse(now);
  return Number.isFinite(expiresMs) && Number.isFinite(nowMs) && expiresMs <= nowMs;
}

/** Returns null when the pid is unusable, false only on a definite ESRCH. */
export function isPidAlive(pid: unknown): boolean | null {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return null;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code ?? '') : '';
    return code === 'ESRCH' ? false : true;
  }
}
