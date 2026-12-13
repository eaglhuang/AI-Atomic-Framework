/**
 * Shared lease math: TTL expiry and PID liveness.
 *
 * Single implementation consumed by the runner-sync steward queue, the branch
 * commit queue, and the cross-process resource lock.
 */
export declare function leaseExpiresAtIso(heartbeatAt: string, ttlSeconds: number): string;
export declare function isLeaseExpired(expiresAt: string, now: string): boolean;
/** Returns null when the pid is unusable, false only on a definite ESRCH. */
export declare function isPidAlive(pid: unknown): boolean | null;
