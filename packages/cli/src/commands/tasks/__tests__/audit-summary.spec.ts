import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  compactAuditReport,
  readTasksAuditSnapshot,
  summarizeTasksAudit,
  TASKS_AUDIT_SNAPSHOT_RELATIVE_PATH,
  writeTasksAuditSnapshot
} from '../audit-summary.ts';
import type { TaskAuditFinding, TaskAuditReport } from '../../framework-development/closure-packet-schema/implementation.ts';

function fail(message: string): never {
  console.error(`[audit-summary.spec] ${message}`);
  process.exitCode = 1;
  throw new Error(message);
}

function assert(condition: unknown, message: string) {
  if (!condition) fail(message);
}

function finding(overrides: Partial<TaskAuditFinding>): TaskAuditFinding {
  return { level: 'warning', code: 'ATM_TEST_WARN', path: 'a.md', detail: 'detail', ...overrides };
}

function report(findings: TaskAuditFinding[]): TaskAuditReport {
  return {
    schemaId: 'atm.taskAuditReport',
    specVersion: '0.1.0',
    generatedAt: '2026-12-22T00:00:00.000Z',
    repoIdentity: {} as TaskAuditReport['repoIdentity'],
    inspectedTaskCount: 3,
    inspectedEvidenceCount: 2,
    findings,
    ok: !findings.some((entry) => entry.level === 'error')
  } as TaskAuditReport;
}

const blocking = finding({ level: 'error', code: 'ATM_TEST_ERR', path: 'x.json', taskId: 'T-1' });
const warnA = finding({ code: 'ATM_TEST_WARN', path: 'a.md', taskId: 'T-2' });
const warnB = finding({ code: 'ATM_TEST_WARN', path: 'b.md', taskId: 'T-3' });
const acked = finding({ code: 'ATM_TEST_WARN', path: 'c.md', acknowledged: true });

// First run: no baseline. Blocking findings stay complete; warnings are counted, not listed as new.
const first = summarizeTasksAudit(report([blocking, warnA, warnB, acked]), null);
assert(first.blockingFindings.length === 1 && first.blockingFindings[0] === blocking, 'blocking finding must be returned in full');
assert(first.activeWarnings.length === 2, 'acknowledged warnings must not count as active');
assert(first.comparison === 'no-baseline', 'first run must report no-baseline');
assert(first.newOrChangedWarnings.length === 0, 'no-baseline run must not list new warnings');
assert(first.warningCountsByCode.ATM_TEST_WARN === 2, 'per-code counts must be kept');

// Snapshot round-trip in a temp repo, then a second run with one new, one changed, one resolved warning.
const repo = mkdtempSync(path.join(tmpdir(), 'audit-summary-'));
try {
  writeTasksAuditSnapshot(repo, first.activeWarnings);
  assert(existsSync(path.join(repo, TASKS_AUDIT_SNAPSHOT_RELATIVE_PATH)), 'snapshot must be written to the fixed path');
  const snapshot = readTasksAuditSnapshot(repo);
  assert(snapshot !== null && snapshot.warnings.length === 2, 'snapshot must round-trip');

  const changedB = finding({ code: 'ATM_TEST_WARN', path: 'b.md', taskId: 'T-3', detail: 'new detail' });
  const newWarn = finding({ code: 'ATM_TEST_NEW', path: 'd.md' });
  const second = summarizeTasksAudit(report([blocking, warnA, changedB, newWarn]), snapshot);
  assert(second.comparison === 'baseline', 'second run must compare against baseline');
  const listed = second.newOrChangedWarnings.map((entry) => entry.path).sort();
  assert(listed.join(',') === 'b.md,d.md', `new and changed warnings must be listed, got ${listed.join(',')}`);
  assert(second.resolvedWarningCount === 0, 'nothing resolved in this step');

  // Overwrite, never append: a second write leaves exactly one snapshot file with the latest content.
  writeTasksAuditSnapshot(repo, [warnA]);
  const raw = readFileSync(path.join(repo, TASKS_AUDIT_SNAPSHOT_RELATIVE_PATH), 'utf8');
  assert(JSON.parse(raw).warnings.length === 1, 'snapshot must be overwritten, not accumulated');
} finally {
  rmSync(repo, { recursive: true, force: true });
}

// Two warnings sharing one key but with different details must both be stable across runs.
const dupA = finding({ code: 'ATM_DUP', path: 'same.md', taskId: 'T-9', detail: 'alpha' });
const dupB = finding({ code: 'ATM_DUP', path: 'same.md', taskId: 'T-9', detail: 'beta' });
const dupRepo = mkdtempSync(path.join(tmpdir(), 'audit-dup-'));
try {
  writeTasksAuditSnapshot(dupRepo, [dupA, dupB]);
  const dupSnapshot = readTasksAuditSnapshot(dupRepo);
  const stable = summarizeTasksAudit(report([dupA, dupB]), dupSnapshot);
  assert(stable.newOrChangedWarnings.length === 0, 'unchanged duplicate-key warnings must not be reported as changed');
  assert(stable.resolvedWarningCount === 0, 'unchanged duplicate-key warnings must not count as resolved');
} finally {
  rmSync(dupRepo, { recursive: true, force: true });
}

// Compact report drops the full findings array but keeps blocking findings and counts.
const compact = compactAuditReport(report([blocking, warnA, warnB]));
assert(compact.findingCount === 3, 'compact report must keep the total finding count');
assert(compact.findingsScope === 'blocking-only', 'compact report must mark its findings scope');
assert((compact.findings as TaskAuditFinding[]).length === 1, 'compact report must keep only blocking findings');

console.log('[audit-summary.spec] all assertions passed');
