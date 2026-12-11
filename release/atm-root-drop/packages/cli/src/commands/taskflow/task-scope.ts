import path from 'node:path';
import { sanitizeTaskDirectionAllowedFiles, getCanonicalAllowedFilesForTask } from '../task-direction.ts';
import { resolveStoredPlanningPath } from '../planning-repo-root.ts';
import { relativePathFrom } from '../shared.ts';
import { normalizeRelativePath } from '../tasks/task-file-io-helpers.ts';
import { normalizeMarkdownPathDeclaration } from './markdown-paths.ts';

function extractTaskStringList(taskDocument: Record<string, unknown>, key: string): string[] {
  const value = taskDocument[key];
  return Array.isArray(value)
    ? value.map((entry) => typeof entry === 'string' ? normalizeMarkdownPathDeclaration(entry) : '').filter(Boolean)
    : [];
}

function normalizeTaskScopePaths(cwd: string, values: readonly string[]): readonly string[] {
  return sanitizeTaskDirectionAllowedFiles(values.map((entry) => {
    const normalized = normalizeRelativePath(entry);
    if (!normalized) return '';
    return path.isAbsolute(normalized)
      ? normalizeRelativePath(relativePathFrom(cwd, normalized))
      : normalized;
  }));
}

function sourcePlanPathOf(taskDocument: Record<string, unknown>): string | null {
  const source = taskDocument.source;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  const planPath = (source as Record<string, unknown>).planPath;
  return typeof planPath === 'string' && planPath.trim() ? planPath.trim() : null;
}

function extractPlanningScopedFiles(taskDocument: Record<string, unknown>, cwd: string): readonly string[] {
  const taskDirectionLock = taskDocument.taskDirectionLock && typeof taskDocument.taskDirectionLock === 'object' && !Array.isArray(taskDocument.taskDirectionLock)
    ? taskDocument.taskDirectionLock as Record<string, unknown>
    : {};
  return normalizeTaskScopePaths(cwd, [
    sourcePlanPathOf(taskDocument) ?? '',
    ...extractTaskStringList(taskDirectionLock, 'planningReadOnlyPaths'),
    ...extractTaskStringList(taskDirectionLock, 'planningMirrorPaths'),
    ...extractTaskStringList(taskDocument, 'planningReadOnlyPaths'),
    ...extractTaskStringList(taskDocument, 'planningMirrorPaths')
  ]);
}

function isPlanningScopedPath(cwd: string, filePath: string, planningScopedFiles: readonly string[]): boolean {
  if (planningScopedFiles.includes(filePath)) return true;
  if (filePath.endsWith('.task.md')) return true;
  return resolveStoredPlanningPath(cwd, filePath).isExternalPlanning;
}

function extractRuntimeScopeFiles(taskDocument: Record<string, unknown>, cwd: string, taskId: string): readonly string[] {
  const taskDirectionLock = taskDocument.taskDirectionLock && typeof taskDocument.taskDirectionLock === 'object' && !Array.isArray(taskDocument.taskDirectionLock)
    ? taskDocument.taskDirectionLock as Record<string, unknown>
    : {};
  const claim = taskDocument.claim && typeof taskDocument.claim === 'object' && !Array.isArray(taskDocument.claim)
    ? taskDocument.claim as Record<string, unknown>
    : {};
  const lockAllowedFiles = getCanonicalAllowedFilesForTask(cwd, taskId) ?? [];
  return normalizeTaskScopePaths(cwd, [
    ...lockAllowedFiles,
    ...extractTaskStringList(taskDirectionLock, 'allowedFiles'),
    ...extractTaskStringList(claim, 'files')
  ]);
}

export function resolveTaskflowDeclaredFiles(cwd: string, taskId: string, taskDocument: Record<string, unknown>): readonly string[] {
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
export function resolveTaskflowPlanningOwnedDeliverables(input: {
  cwd: string;
  taskDocument: Record<string, unknown>;
  planningRepoRoot: string | null;
  planningRelativePaths: readonly string[];
  /** Deliverables enforced by the close bundle; defaults to the declared `deliverables` list. */
  candidateDeliverables?: readonly string[];
}): readonly string[] {
  if (!input.planningRepoRoot || path.resolve(input.planningRepoRoot) !== path.resolve(input.cwd)) return [];
  const planningStaged = new Set(normalizeTaskScopePaths(input.cwd, input.planningRelativePaths));
  if (planningStaged.size === 0) return [];
  const planningScopedFiles = extractPlanningScopedFiles(input.taskDocument, input.cwd);
  return normalizeTaskScopePaths(input.cwd, input.candidateDeliverables ?? extractTaskStringList(input.taskDocument, 'deliverables'))
    .filter((entry) => planningStaged.has(entry) && isPlanningScopedPath(input.cwd, entry, planningScopedFiles));
}

export function resolveTaskflowEffectiveDeliverables(cwd: string, taskId: string, taskDocument: Record<string, unknown>): readonly string[] {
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
