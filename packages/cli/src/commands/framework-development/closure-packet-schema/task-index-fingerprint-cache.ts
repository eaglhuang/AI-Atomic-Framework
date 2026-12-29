import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Fingerprint-gated reuse of the parsed .task.md index.
// Only the .task.md scan result is cached. The fingerprint is built from
// (relative path, size, mtime) of every .task.md file. Locks, claims, git
// state and worktree cleanliness are never stored here; callers read them fresh.
// If the fingerprint cannot be computed, the caller gets a full scan and no cache write.

export const TASK_INDEX_CACHE_RELATIVE_PATH = '.atm/runtime/audit-cache/task-index.json';
const TASK_INDEX_CACHE_VERSION = 1;

interface TaskIndexCacheFile {
  readonly version: number;
  readonly fingerprint: string;
  readonly items: readonly unknown[];
}

export interface TaskIndexCacheOutcome<T> {
  readonly items: readonly T[];
  readonly cacheHit: boolean;
  readonly fingerprint: string | null;
}

export interface TaskIndexCacheOptions<T> {
  readonly root: string;
  readonly absolutePaths: readonly string[];
  readonly parse: (absolutePath: string) => T;
}

// Returns null when any file cannot be stat'ed, so the caller falls back to a full scan.
export function computeTaskFileFingerprint(root: string, absolutePaths: readonly string[]): string | null {
  try {
    const lines = absolutePaths.map((absolutePath) => {
      const stats = statSync(absolutePath);
      const relativePath = path.relative(root, absolutePath).split(path.sep).join('/');
      return `${relativePath}\t${stats.size}\t${stats.mtimeMs}`;
    });
    lines.sort();
    return createHash('sha256').update(lines.join('\n')).digest('hex');
  } catch {
    return null;
  }
}

function readCacheFile(cachePath: string): TaskIndexCacheFile | null {
  try {
    const parsed = JSON.parse(readFileSync(cachePath, 'utf8')) as Partial<TaskIndexCacheFile>;
    if (parsed.version !== TASK_INDEX_CACHE_VERSION) return null;
    if (typeof parsed.fingerprint !== 'string' || !Array.isArray(parsed.items)) return null;
    return parsed as TaskIndexCacheFile;
  } catch {
    return null;
  }
}

export function readTaskIndexWithFingerprintCache<T>(options: TaskIndexCacheOptions<T>): TaskIndexCacheOutcome<T> {
  const cachePath = path.join(options.root, TASK_INDEX_CACHE_RELATIVE_PATH);
  const fingerprint = computeTaskFileFingerprint(options.root, options.absolutePaths);

  if (fingerprint !== null) {
    const cached = readCacheFile(cachePath);
    if (cached !== null && cached.fingerprint === fingerprint) {
      return { items: cached.items as readonly T[], cacheHit: true, fingerprint };
    }
  }

  const items = options.absolutePaths.map((absolutePath) => options.parse(absolutePath));

  // Store only if no file changed while parsing; otherwise the cache could pair stale items with a new fingerprint.
  if (fingerprint !== null && computeTaskFileFingerprint(options.root, options.absolutePaths) === fingerprint) {
    try {
      mkdirSync(path.dirname(cachePath), { recursive: true });
      const payload: TaskIndexCacheFile = { version: TASK_INDEX_CACHE_VERSION, fingerprint, items };
      writeFileSync(cachePath, JSON.stringify(payload), 'utf8');
    } catch {
      // Cache write is best-effort; a failed write only costs the next run a full scan.
    }
  }

  return { items, cacheHit: false, fingerprint };
}
