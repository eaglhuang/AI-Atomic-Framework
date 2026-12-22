import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { TaskAuditFinding, TaskAuditReport } from '../framework-development/closure-packet-schema/implementation.ts';

// Fixed, single-file snapshot of the last non-staged audit. It is overwritten on every
// run, never appended, so repeated Stop-hook runs cannot accumulate log growth.
export const TASKS_AUDIT_SNAPSHOT_RELATIVE_PATH = '.atm/runtime/tasks-audit-last.json';
const TASKS_AUDIT_SNAPSHOT_SCHEMA_ID = 'atm.tasksAuditSnapshot.v1';

interface TasksAuditSnapshotEntry {
  readonly key: string;
  readonly digest: string;
}

export interface TasksAuditSnapshot {
  readonly schemaId: typeof TASKS_AUDIT_SNAPSHOT_SCHEMA_ID;
  readonly writtenAt: string;
  readonly warnings: readonly TasksAuditSnapshotEntry[];
}

export interface TasksAuditSummary {
  readonly activeWarnings: readonly TaskAuditFinding[];
  readonly blockingFindings: readonly TaskAuditFinding[];
  readonly warningCountsByCode: Record<string, number>;
  readonly comparison: 'baseline' | 'no-baseline';
  readonly newOrChangedWarnings: readonly TaskAuditFinding[];
  readonly resolvedWarningCount: number;
}

function findingKey(finding: TaskAuditFinding): string {
  return [finding.code, finding.path, finding.taskId ?? ''].join('\t');
}

function findingDigest(finding: TaskAuditFinding): string {
  return createHash('sha256').update(finding.detail).digest('hex').slice(0, 16);
}

function countByCode(findings: readonly TaskAuditFinding[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const finding of findings) {
    counts[finding.code] = (counts[finding.code] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)));
}

export function readTasksAuditSnapshot(cwd: string): TasksAuditSnapshot | null {
  const file = path.join(cwd, TASKS_AUDIT_SNAPSHOT_RELATIVE_PATH);
  if (!existsSync(file)) {
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<TasksAuditSnapshot>;
    if (parsed.schemaId !== TASKS_AUDIT_SNAPSHOT_SCHEMA_ID || !Array.isArray(parsed.warnings)) {
      return null;
    }
    return parsed as TasksAuditSnapshot;
  } catch {
    // A corrupt snapshot is treated as no baseline; it is overwritten on the next non-staged run.
    return null;
  }
}

export function writeTasksAuditSnapshot(cwd: string, activeWarnings: readonly TaskAuditFinding[]): void {
  const file = path.join(cwd, TASKS_AUDIT_SNAPSHOT_RELATIVE_PATH);
  mkdirSync(path.dirname(file), { recursive: true });
  const snapshot: TasksAuditSnapshot = {
    schemaId: TASKS_AUDIT_SNAPSHOT_SCHEMA_ID,
    writtenAt: new Date().toISOString(),
    warnings: activeWarnings.map((finding) => ({ key: findingKey(finding), digest: findingDigest(finding) }))
  };
  writeFileSync(file, `${JSON.stringify(snapshot)}\n`, 'utf8');
}

// Pure: derives the compact view from a full report and the previous snapshot.
// The blocking set is never truncated: every error-level finding is returned in full.
export function summarizeTasksAudit(report: TaskAuditReport, previous: TasksAuditSnapshot | null): TasksAuditSummary {
  const activeWarnings = report.findings.filter((finding) => !finding.acknowledged && finding.level === 'warning');
  const blockingFindings = report.findings.filter((finding) => finding.level === 'error');
  if (!previous) {
    return {
      activeWarnings,
      blockingFindings,
      warningCountsByCode: countByCode(activeWarnings),
      comparison: 'no-baseline',
      newOrChangedWarnings: [],
      resolvedWarningCount: 0
    };
  }
  // Several warnings can share one key (same code, path and task) with different details, so
  // each key maps to the full set of digests seen last run, not just one.
  const priorDigests = new Map<string, Set<string>>();
  for (const entry of previous.warnings) {
    const digests = priorDigests.get(entry.key) ?? new Set<string>();
    digests.add(entry.digest);
    priorDigests.set(entry.key, digests);
  }
  const currentKeys = new Set(activeWarnings.map(findingKey));
  return {
    activeWarnings,
    blockingFindings,
    warningCountsByCode: countByCode(activeWarnings),
    comparison: 'baseline',
    newOrChangedWarnings: activeWarnings.filter((finding) => !priorDigests.get(findingKey(finding))?.has(findingDigest(finding))),
    resolvedWarningCount: [...priorDigests.keys()].filter((key) => !currentKeys.has(key)).length
  };
}

// The compact report keeps every count and the blocking findings, but drops the full
// findings array. Full data is still available via --full or --out.
export function compactAuditReport(report: TaskAuditReport): Record<string, unknown> {
  const { findings: _findings, ...rest } = report;
  return {
    ...rest,
    findingCount: report.findings.length,
    findings: report.findings.filter((finding) => finding.level === 'error'),
    findingsScope: 'blocking-only'
  };
}
