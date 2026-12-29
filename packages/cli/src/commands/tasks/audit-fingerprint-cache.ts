import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Fingerprint-gated reuse of a full tasks audit result.
// Rules: --staged never uses the cache; any unreadable input means a full run;
// the cached result is reused only when the whole fingerprint is identical.

const CACHE_RELATIVE_PATH = '.atm/runtime/audit-cache/tasks-audit.json';
const TASK_ROOTS = ['.atm/history/tasks', 'tasks'];
const EVIDENCE_ROOTS = [
  '.atm/history/evidence',
  'atomic_workbench/evidence',
  'atomic_workbench/atomization-coverage',
  'atomic_workbench/graduation-gate',
];
const LOCK_ROOTS = ['.atm/runtime/locks', '.atm/runtime/git-index-leases'];
const BASELINE_RELATIVE_PATH = 'docs/governance/tasks-audit-warning-baseline.json';
const CONFIG_RELATIVE_PATH = '.atm/config.json';
// Audit program sources, resolved relative to this module's own directory.
const AUDIT_SOURCE_RELATIVE_PATHS = [
  './audit-fingerprint-cache.ts',
  './legacy/implementation.ts',
  './audit-summary.ts',
  './audit-changed-scope.ts',
  '../framework-development/closure-packet-schema/implementation.ts',
];

export interface TasksAuditCacheOptions {
  readonly staged?: boolean;
  readonly changedFiles?: readonly string[];
}

interface TasksAuditCacheFile {
  readonly fingerprint: string;
  readonly result: unknown;
}

const sha256 = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex');

// Lists files under a root recursively. A missing root counts as empty; other errors throw.
function listFilesRecursive(absoluteRoot: string): string[] {
  if (!existsSync(absoluteRoot)) return [];
  const found: string[] = [];
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolutePath);
      else if (entry.isFile()) found.push(absolutePath);
    }
  };
  visit(absoluteRoot);
  return found.sort();
}

const toPosix = (absolutePath: string, root: string): string => path.relative(root, absolutePath).split(path.sep).join('/');

function gitHead(root: string): string | null {
  const result = spawnSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0 || typeof result.stdout !== 'string') return null;
  const head = result.stdout.trim();
  return /^[0-9a-f]{40,64}$/.test(head) ? head : null;
}

function auditSourceHash(): string | null {
  const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
  const parts = AUDIT_SOURCE_RELATIVE_PATHS.map((relativePath) => {
    const absolutePath = path.resolve(moduleDirectory, relativePath);
    return `${relativePath}=${sha256(readFileSync(absolutePath))}`;
  });
  return sha256(parts.join('\n'));
}

// Returns the input description, or null when any input cannot be read.
function buildFingerprintInputs(root: string, changedFiles: readonly string[] | undefined): Record<string, unknown> | null {
  try {
    const head = gitHead(root);
    if (head === null) return null;

    const tasks = TASK_ROOTS.flatMap((relativeRoot) => {
      const absoluteRoot = path.join(root, relativeRoot);
      return listFilesRecursive(absoluteRoot)
        .filter((filePath) => filePath.endsWith('.json') || filePath.endsWith('.task.md'))
        .map((filePath) => `${toPosix(filePath, root)}=${sha256(readFileSync(filePath))}`);
    });

    const evidence = EVIDENCE_ROOTS.flatMap((relativeRoot) => {
      const absoluteRoot = path.join(root, relativeRoot);
      return listFilesRecursive(absoluteRoot)
        .filter((filePath) => filePath.endsWith('.json'))
        .map((filePath) => {
          const stats = statSync(filePath);
          return `${toPosix(filePath, root)}|${stats.size}|${stats.mtimeMs}`;
        });
    });

    const locks = LOCK_ROOTS.flatMap((relativeRoot) => {
      const absoluteRoot = path.join(root, relativeRoot);
      return listFilesRecursive(absoluteRoot).map((filePath) => `${toPosix(filePath, root)}=${sha256(readFileSync(filePath))}`);
    });

    const baselinePath = path.join(root, BASELINE_RELATIVE_PATH);
    const baseline = existsSync(baselinePath) ? sha256(readFileSync(baselinePath)) : 'absent';

    // .atm/config.json sets the ledger policy (mode, paths.tasks), so it is a fingerprint input too.
    const configPath = path.join(root, CONFIG_RELATIVE_PATH);
    const config = existsSync(configPath) ? sha256(readFileSync(configPath)) : 'absent';

    return {
      head,
      config,
      tasks,
      evidence,
      locks,
      baseline,
      auditSource: auditSourceHash(),
      changedFiles: changedFiles === undefined ? null : [...changedFiles].sort(),
    };
  } catch {
    return null;
  }
}

export function computeTasksAuditFingerprint(root: string, changedFiles?: readonly string[]): string | null {
  const inputs = buildFingerprintInputs(root, changedFiles);
  return inputs === null ? null : sha256(JSON.stringify(inputs));
}

function readCacheFile(cachePath: string): TasksAuditCacheFile | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(cachePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    const candidate = parsed as Partial<TasksAuditCacheFile>;
    if (typeof candidate.fingerprint !== 'string' || !('result' in candidate)) return null;
    return { fingerprint: candidate.fingerprint, result: candidate.result };
  } catch {
    return null;
  }
}

// Runs the audit, or reuses the cached result when the fingerprint is identical.
// A failed audit result is cached and reused as-is, like a passing one.
export function runTasksAuditWithFingerprintCache<T>(
  root: string,
  options: TasksAuditCacheOptions,
  runAudit: () => T,
): T {
  // Kill switch: ATM_AUDIT_CACHE=0 forces the full audit and never reads or writes the cache file.
  if (process.env.ATM_AUDIT_CACHE === '0') return runAudit();
  if (options.staged) return runAudit();
  const fingerprint = computeTasksAuditFingerprint(root, options.changedFiles);
  if (fingerprint === null) return runAudit();

  const cachePath = path.join(root, CACHE_RELATIVE_PATH);
  const cached = readCacheFile(cachePath);
  if (cached && cached.fingerprint === fingerprint) return cached.result as T;

  const result = runAudit();
  try {
    mkdirSync(path.dirname(cachePath), { recursive: true });
    const payload: TasksAuditCacheFile = { fingerprint, result };
    writeFileSync(cachePath, `${JSON.stringify(payload)}\n`, 'utf8');
  } catch {
    // Cache write failure must not change the audit outcome.
  }
  return result;
}
