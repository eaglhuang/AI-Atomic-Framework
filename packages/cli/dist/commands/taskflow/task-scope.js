import path from 'node:path';
import { sanitizeTaskDirectionAllowedFiles, getCanonicalAllowedFilesForTask } from '../task-direction.js';
import { resolveStoredPlanningPath } from '../planning-repo-root.js';
import { relativePathFrom } from '../shared.js';
import { normalizeRelativePath } from '../tasks/task-file-io-helpers.js';
import { normalizeMarkdownPathDeclaration } from './markdown-paths.js';
function extractTaskStringList(taskDocument, key) {
    const value = taskDocument[key];
    return Array.isArray(value)
        ? value.map((entry) => typeof entry === 'string' ? normalizeMarkdownPathDeclaration(entry) : '').filter(Boolean)
        : [];
}
function normalizeTaskScopePaths(cwd, values) {
    return sanitizeTaskDirectionAllowedFiles(values.map((entry) => {
        const normalized = normalizeRelativePath(entry);
        if (!normalized)
            return '';
        return path.isAbsolute(normalized)
            ? normalizeRelativePath(relativePathFrom(cwd, normalized))
            : normalized;
    }));
}
function sourcePlanPathOf(taskDocument) {
    const source = taskDocument.source;
    if (!source || typeof source !== 'object' || Array.isArray(source))
        return null;
    const planPath = source.planPath;
    return typeof planPath === 'string' && planPath.trim() ? planPath.trim() : null;
}
function extractPlanningScopedFiles(taskDocument, cwd) {
    const taskDirectionLock = taskDocument.taskDirectionLock && typeof taskDocument.taskDirectionLock === 'object' && !Array.isArray(taskDocument.taskDirectionLock)
        ? taskDocument.taskDirectionLock
        : {};
    return normalizeTaskScopePaths(cwd, [
        sourcePlanPathOf(taskDocument) ?? '',
        ...extractTaskStringList(taskDirectionLock, 'planningReadOnlyPaths'),
        ...extractTaskStringList(taskDirectionLock, 'planningMirrorPaths'),
        ...extractTaskStringList(taskDocument, 'planningReadOnlyPaths'),
        ...extractTaskStringList(taskDocument, 'planningMirrorPaths')
    ]);
}
function isPlanningScopedPath(cwd, filePath, planningScopedFiles) {
    if (planningScopedFiles.includes(filePath))
        return true;
    if (filePath.endsWith('.task.md'))
        return true;
    return resolveStoredPlanningPath(cwd, filePath).isExternalPlanning;
}
function extractRuntimeScopeFiles(taskDocument, cwd, taskId) {
    const taskDirectionLock = taskDocument.taskDirectionLock && typeof taskDocument.taskDirectionLock === 'object' && !Array.isArray(taskDocument.taskDirectionLock)
        ? taskDocument.taskDirectionLock
        : {};
    const claim = taskDocument.claim && typeof taskDocument.claim === 'object' && !Array.isArray(taskDocument.claim)
        ? taskDocument.claim
        : {};
    const lockAllowedFiles = getCanonicalAllowedFilesForTask(cwd, taskId) ?? [];
    return normalizeTaskScopePaths(cwd, [
        ...lockAllowedFiles,
        ...extractTaskStringList(taskDirectionLock, 'allowedFiles'),
        ...extractTaskStringList(claim, 'files')
    ]);
}
export function resolveTaskflowDeclaredFiles(cwd, taskId, taskDocument) {
    const planningScopedFiles = extractPlanningScopedFiles(taskDocument, cwd);
    const declaredTargetFiles = normalizeTaskScopePaths(cwd, [
        ...extractTaskStringList(taskDocument, 'deliverables'),
        ...extractTaskStringList(taskDocument, 'scopePaths'),
        ...extractTaskStringList(taskDocument, 'targetAllowedFiles')
    ]);
    const runtimeTargetFiles = extractRuntimeScopeFiles(taskDocument, cwd, taskId)
        .filter((entry) => !isPlanningScopedPath(cwd, entry, planningScopedFiles));
    // Once a task has an active direction lock, it is the write authority.  The
    // card's deliverable labels remain useful before claim, but must not widen a
    // bounded runtime claim during pre-close or governed auto-staging.
    return runtimeTargetFiles.length > 0
        ? runtimeTargetFiles
        : declaredTargetFiles;
}
/**
 * Planning-scope classifier for the close bundle (INV-ATM-009).  Of the
 * deliverables the bundle actually enforces -- whether declared in
 * `deliverables` or derived by the close flow (e.g. the `scopePaths`
 * fallback that pulls in the task card) -- returns the ones that the
 * target-scope resolvers above classify as planning-scoped (the card's own
 * planning source) and that the planning closeback commits in the same
 * repository.  `resolveTaskflowDeclaredFiles` strips these from the target
 * write authority, so the close bundle must route them to the planning commit
 * instead of rejecting them as target deliverables outside the direction lock.
 * Anything not staged by a same-repo planning closeback (other cards, real
 * target files, cross-repo planning paths) stays a target deliverable and
 * keeps the fail-closed direction-lock check.
 */
export function resolveTaskflowPlanningOwnedDeliverables(input) {
    if (!input.planningRepoRoot || path.resolve(input.planningRepoRoot) !== path.resolve(input.cwd))
        return [];
    const planningStaged = new Set(normalizeTaskScopePaths(input.cwd, input.planningRelativePaths));
    if (planningStaged.size === 0)
        return [];
    const planningScopedFiles = extractPlanningScopedFiles(input.taskDocument, input.cwd);
    return normalizeTaskScopePaths(input.cwd, input.candidateDeliverables ?? extractTaskStringList(input.taskDocument, 'deliverables'))
        .filter((entry) => planningStaged.has(entry) && isPlanningScopedPath(input.cwd, entry, planningScopedFiles));
}
export function resolveTaskflowEffectiveDeliverables(cwd, taskId, taskDocument) {
    const planningScopedFiles = extractPlanningScopedFiles(taskDocument, cwd);
    const declaredTargetFiles = normalizeTaskScopePaths(cwd, [
        ...extractTaskStringList(taskDocument, 'deliverables'),
        ...extractTaskStringList(taskDocument, 'targetAllowedFiles')
    ]);
    const runtimeTargetFiles = extractRuntimeScopeFiles(taskDocument, cwd, taskId)
        .filter((entry) => !isPlanningScopedPath(cwd, entry, planningScopedFiles));
    const effectiveFiles = runtimeTargetFiles.length > 0
        ? runtimeTargetFiles
        : declaredTargetFiles;
    return effectiveFiles
        .filter((entry) => !entry.startsWith('.atm/'));
}
