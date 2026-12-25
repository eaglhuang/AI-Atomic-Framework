import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
// Fixed, single-file snapshot of the last non-staged audit. It is overwritten on every
// run, never appended, so repeated Stop-hook runs cannot accumulate log growth.
export const TASKS_AUDIT_SNAPSHOT_RELATIVE_PATH = '.atm/runtime/tasks-audit-last.json';
const TASKS_AUDIT_SNAPSHOT_SCHEMA_ID = 'atm.tasksAuditSnapshot.v1';
function findingKey(finding) {
    return [finding.code, finding.path, finding.taskId ?? ''].join('\t');
}
function findingDigest(finding) {
    return createHash('sha256').update(finding.detail).digest('hex').slice(0, 16);
}
function countByCode(findings) {
    const counts = {};
    for (const finding of findings) {
        counts[finding.code] = (counts[finding.code] ?? 0) + 1;
    }
    return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)));
}
export function readTasksAuditSnapshot(cwd) {
    const file = path.join(cwd, TASKS_AUDIT_SNAPSHOT_RELATIVE_PATH);
    if (!existsSync(file)) {
        return null;
    }
    try {
        const parsed = JSON.parse(readFileSync(file, 'utf8'));
        if (parsed.schemaId !== TASKS_AUDIT_SNAPSHOT_SCHEMA_ID || !Array.isArray(parsed.warnings)) {
            return null;
        }
        return parsed;
    }
    catch {
        // A corrupt snapshot is treated as no baseline; it is overwritten on the next non-staged run.
        return null;
    }
}
export function writeTasksAuditSnapshot(cwd, activeWarnings) {
    const file = path.join(cwd, TASKS_AUDIT_SNAPSHOT_RELATIVE_PATH);
    mkdirSync(path.dirname(file), { recursive: true });
    const snapshot = {
        schemaId: TASKS_AUDIT_SNAPSHOT_SCHEMA_ID,
        writtenAt: new Date().toISOString(),
        warnings: activeWarnings.map((finding) => ({ key: findingKey(finding), digest: findingDigest(finding) }))
    };
    writeFileSync(file, `${JSON.stringify(snapshot)}\n`, 'utf8');
}
// Pure: derives the compact view from a full report and the previous snapshot.
// The blocking set is never truncated: every error-level finding is returned in full.
export function summarizeTasksAudit(report, previous) {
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
    const priorDigests = new Map();
    for (const entry of previous.warnings) {
        const digests = priorDigests.get(entry.key) ?? new Set();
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
export function compactAuditReport(report) {
    const { findings: _findings, ...rest } = report;
    return {
        ...rest,
        findingCount: report.findings.length,
        findings: report.findings.filter((finding) => finding.level === 'error'),
        findingsScope: 'blocking-only'
    };
}
