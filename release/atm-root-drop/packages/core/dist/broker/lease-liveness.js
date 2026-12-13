/**
 * Shared lease math: TTL expiry and PID liveness.
 *
 * Single implementation consumed by the runner-sync steward queue, the branch
 * commit queue, and the cross-process resource lock.
 */
export function leaseExpiresAtIso(heartbeatAt, ttlSeconds) {
    return new Date(Date.parse(heartbeatAt) + ttlSeconds * 1000).toISOString();
}
export function isLeaseExpired(expiresAt, now) {
    const expiresMs = Date.parse(expiresAt);
    const nowMs = Date.parse(now);
    return Number.isFinite(expiresMs) && Number.isFinite(nowMs) && expiresMs <= nowMs;
}
/** Returns null when the pid is unusable, false only on a definite ESRCH. */
export function isPidAlive(pid) {
    if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0)
        return null;
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code ?? '') : '';
        return code === 'ESRCH' ? false : true;
    }
}
