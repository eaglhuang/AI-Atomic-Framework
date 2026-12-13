import { writeCloseAtomic } from './close-attempt.js';
import { resolveCandidateFiles, stageExactCandidateFiles, assertFinalCandidateIndex, candidateGit, nulPaths } from '../git-governance/implementation/candidate-file-policy.js';
import { resolveCandidateAttributionAuthority } from '../git-governance/implementation/candidate-attribution.js';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, lstatSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildTaskflowCommitMessage } from './commit-messages.js';
import { withCloseTransactionMutex, assertActiveCloseLease } from './close-transaction-mutex.js';
import { expandDirectoryDeliverableDeclarations, isHistoricalEvidenceOnlyScope } from '../tasks/historical-delivery.js';
import { loadTaskDocumentOrThrow } from '../tasks/public-surface.js';
import { assertCloseWindowStagingAllowed, readCloseWindowStagedIndexLockReport } from '../tasks/close-window-lock.js';
import { validateStrictPathHeuristic } from '../tasks/task-import-validators.js';
import { listCurrentTaskCloseEvidenceFiles } from './current-task-close-evidence.js';
import { resolveTaskflowDeclaredFiles, resolveTaskflowEffectiveDeliverables, resolveTaskflowPlanningOwnedDeliverables } from './task-scope.js';
import { isTaskflowDeliverableEligiblePath } from './atm-deliverable-paths.js';
import { listTaskOwnedProtectedOverrideAuditFiles, resolveActorGitIdentityForCommit } from '../git-governance.js';
import { resolveCommitLaneSessionId } from '../git-governance/implementation.js';
import { resolveActorWorkSession } from '../actor-session.js';
import { resolvePlanningPathFromStored } from '../planning-repo-root.js';
import { CliError, quoteCliValue } from '../shared.js';
import { assertTaskflowGitAuthor } from './git-author-guard.js';
import { isPathAllowedByScope } from '../work-channels.js';
import { resolveRunnerPublicationCloseHandoff } from '../framework-development/runner-publication-close-handoff.js';
import { normalizeMarkdownPathDeclaration } from './markdown-paths.js';
import { buildGitIndexLeaseParkPlan, inspectGitIndexOwnership, parkGitIndexLease, restoreGitIndexLease } from '../git-index-ownership.js';
import { executeTaskScopedCommitTransaction } from '../git-governance/task-scoped-commit-transaction.js';
import { recordGitIndexRestoreFailure } from '../git-governance/implementation/git-index-transaction.js';
import { issueCloseTransactionHookReceipt } from './close-transaction-hook-receipt.js';
import { inspectTouchedPhysicalLineBudget } from '../git-governance/commit-scope-policy.js';
import { listTaskDeclaredIgnoredWorktreeFiles } from '../git-governance/implementation/task-ignored-deliverable-discovery.js';
function uniqueSorted(values) {
    return [...new Set(values.map((value) => value.replace(/\\/g, '/')).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}
export function buildTaskflowCommitBatchEvidence(input) { const waveId = String(input.waveId ?? '').trim(); const surfaceFamily = String(input.surfaceFamily ?? input.branchName ?? '').trim(); const taskIds = uniqueSorted(input.taskIds); if (!waveId || !surfaceFamily || taskIds.length < 2)
    return null; return { schemaId: 'atm.brokerBatchEvidence.v1', batchId: `${waveId}:${surfaceFamily}:${input.branchName ?? 'commit-window'}`, waveId, taskIds, ticketIds: taskIds.map((taskId) => `branch-commit:${input.branchName ?? 'detached-head'}:${taskId}`), sharedSurfaceFamily: surfaceFamily, validators: uniqueSorted(input.validators ?? []), batchRate: 1, buildsPerWave: 1 }; }
function normalizeTaskflowRelativePath(filePath) { return normalizeMarkdownPathDeclaration(filePath).replace(/^\.\//, ''); }
function normalizeRepoRelativePath(repoRoot, filePath) {
    const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(repoRoot, filePath);
    return path.relative(repoRoot, resolved).replace(/\\/g, '/');
}
function listExistingFilesRecursively(root, relativeDirectory) {
    const directory = path.join(root, relativeDirectory);
    if (!existsSync(directory))
        return [];
    const files = [];
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const relativePath = path.posix.join(relativeDirectory.replace(/\\/g, '/'), entry.name);
        const absolutePath = path.join(root, relativePath);
        if (entry.isDirectory()) {
            files.push(...listExistingFilesRecursively(root, relativePath));
        }
        else if (entry.isFile()) {
            files.push(normalizeRepoRelativePath(root, absolutePath));
        }
    }
    return files;
}
function listCurrentTaskGovernanceFiles(root, taskId) {
    const taskFiles = [`.atm/history/tasks/${taskId}.json`].filter((filePath) => existsSync(path.join(root, filePath)));
    const taskEvents = listExistingFilesRecursively(root, `.atm/history/task-events/${taskId}`);
    const handoffHistory = listExistingFilesRecursively(root, `.atm/history/handoff/${taskId}`);
    return uniqueSorted([...taskFiles, ...taskEvents, ...handoffHistory]);
}
function tryGitScalar(cwd, args) { try {
    return execFileSync('git', [...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() || null;
}
catch {
    return null;
} }
function isImmediateTaskflowDeliveryParent(cwd, taskId) { const message = tryGitScalar(cwd, ['log', '-1', '--format=%B']); return message?.includes(`chore(taskflow): deliver ${taskId} source bundle`) === true; }
export const GIT_SUBPROCESS_MAX_BUFFER = 64 * 1024 * 1024;
function runGitOrThrow(cwd, args) { execFileSync('git', [...args], { cwd, encoding: 'utf8', maxBuffer: GIT_SUBPROCESS_MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] }); }
function runGitWithEnv(cwd, args, env) { assertActiveCloseLease(); execFileSync('git', [...args], { cwd, encoding: 'utf8', maxBuffer: GIT_SUBPROCESS_MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'], env }); }
const GIT_PATHSPEC_ARGV_BUDGET = 8_000;
export function chunkGitPathspecs(paths, budget = GIT_PATHSPEC_ARGV_BUDGET) { const chunks = []; let current = []; let size = 0; for (const path of paths) {
    const nextSize = Buffer.byteLength(path, 'utf8') + 1;
    if (current.length > 0 && size + nextSize > budget) {
        chunks.push(current);
        current = [];
        size = 0;
    }
    current.push(path);
    size += nextSize;
} if (current.length > 0)
    chunks.push(current); return chunks; }
function stageGitPathspecs(cwd, paths, env, declaredPaths = []) { const policy = { declaredPaths }; const files = resolveCandidateFiles(cwd, paths, policy, env); stageExactCandidateFiles(cwd, files, env); if (env)
    assertFinalCandidateIndex(cwd, env, policy); }
function stageGitFileContents(cwd, contents, env) { for (const [file, content] of Object.entries(contents)) {
    const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd, input: content, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], env }).trim();
    runGitWithEnv(cwd, ['update-index', '--add', '--cacheinfo', `100644,${blob},${file}`], env);
} }
function resolveTaskflowCommitLaneSessionId(input) { const session = input.actorId && input.taskId ? resolveActorWorkSession(input.repoRoot, { actorId: input.actorId, taskId: input.taskId, includeNonActive: true }) : null; return resolveCommitLaneSessionId({ session }); }
function readGitRoot(startPath) {
    const probe = existsSync(startPath) && statSync(startPath).isDirectory() ? startPath : path.dirname(startPath);
    const root = tryGitScalar(probe, ['rev-parse', '--show-toplevel']);
    return root ? path.resolve(root) : null;
}
function sha256Text(value) { return createHash('sha256').update(value).digest('hex'); }
function sha256Json(value) {
    return `sha256:${sha256Text(`${JSON.stringify(value, null, 2)}\n`)}`;
}
function taskflowSealManifestPath(taskId) { return `.atm/history/evidence/${taskId}.seal-and-commit.json`; } /** Nested repositories and gitignored run directories surface as directory paths; only regular files carry a payload digest (#373: EISDIR on kit/state/runs). */
export function isRegularPayloadFile(absolutePath) { try {
    return lstatSync(absolutePath).isFile();
}
catch {
    return false;
} }
function readPayloadEntries(repoRoot, stageFiles, excludeFiles = []) {
    if (!repoRoot)
        return [];
    const excluded = new Set(excludeFiles.map((entry) => entry.replace(/\\/g, '/')));
    return uniqueSorted(stageFiles).filter((file) => !excluded.has(file)).filter((file) => isRegularPayloadFile(path.resolve(repoRoot, file))).map((file) => { const absolutePath = path.resolve(repoRoot, file); return { path: file, sha256: `sha256:${sha256Text(readFileSync(absolutePath, 'utf8'))}` }; });
}
function payloadDigest(repoRoot, stageFiles, excludeFiles = []) { return sha256Json(readPayloadEntries(repoRoot, stageFiles, excludeFiles)); }
function evidenceDigest(repoRoot, stageFiles, excludeFiles = []) {
    return payloadDigest(repoRoot, stageFiles.filter((file) => file.startsWith('.atm/history/evidence/')), excludeFiles);
}
function buildSealAndCommitReceipt(input) {
    const manifestPath = taskflowSealManifestPath(input.taskId);
    const targetStageFiles = uniqueSorted(input.targetStageFiles);
    const planningStageFiles = uniqueSorted(input.planningStageFiles);
    const targetPayload = payloadDigest(input.targetRepoRoot, targetStageFiles, [manifestPath]);
    const targetEvidence = evidenceDigest(input.targetRepoRoot, targetStageFiles, [manifestPath]);
    const planningPayload = payloadDigest(input.planningRepoRoot, planningStageFiles);
    const planningEvidence = evidenceDigest(input.planningRepoRoot, planningStageFiles);
    const withoutSeal = { schemaId: 'atm.taskflowSealAndCommitReceipt.v1', taskId: input.taskId, actorId: input.actorId, createdAt: input.createdAt ?? new Date().toISOString(),
        targetHeadBeforeCommit: input.targetRepoRoot ? tryGitScalar(input.targetRepoRoot, ['rev-parse', '--verify', 'HEAD']) : null, planningHeadBeforeCommit: input.planningRepoRoot ? tryGitScalar(input.planningRepoRoot, ['rev-parse', '--verify', 'HEAD']) : null, historicalDeliveryRefs: uniqueSorted(input.historicalDeliveryRefs), historicalBatchRef: input.historicalBatchRef ?? null, manifestPath,
        targetPayloadDigest: targetPayload, targetEvidenceDigest: targetEvidence, planningPayloadDigest: planningPayload, planningEvidenceDigest: planningEvidence };
    return { ...withoutSeal, sealDigest: sha256Json(withoutSeal) };
}
function writeSealAndCommitReceipt(repoRoot, receipt) {
    assertActiveCloseLease();
    if (!repoRoot)
        return receipt;
    const receiptPath = path.resolve(repoRoot, receipt.manifestPath);
    mkdirSync(path.dirname(receiptPath), { recursive: true });
    persistCloseMetadata(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
    return receipt;
}
function appendSealTrailers(messageText, receipt, surface, laneSessionId = null) {
    return [messageText, '',
        `ATM-Seal-Digest: ${receipt.sealDigest}`, `ATM-Payload-Digest: ${surface === 'planning' ? receipt.planningPayloadDigest : receipt.targetPayloadDigest}`, `ATM-Evidence-Digest: ${surface === 'planning' ? receipt.planningEvidenceDigest : receipt.targetEvidenceDigest}`, `ATM-Seal-Manifest: ${receipt.manifestPath}`, `ATM-Target-Head-Before: ${receipt.targetHeadBeforeCommit ?? '<none>'}`,
        `ATM-Planning-Head-Before: ${receipt.planningHeadBeforeCommit ?? '<none>'}`, ...(laneSessionId ? [`ATM-Lane-Session: ${laneSessionId}`] : [])].join('\n');
}
function extractTaskStringList(taskDocument, key) { const value = taskDocument[key]; return Array.isArray(value) ? value.map((entry) => typeof entry === 'string' ? normalizeMarkdownPathDeclaration(entry) : '').filter(Boolean) : []; }
function isCanonicalTaskflowDeliverableCandidate(value) { const normalized = normalizeMarkdownPathDeclaration(value); if (!normalized)
    return false; if (!isTaskflowDeliverableEligiblePath(normalized))
    return false; if (/[\\/]$/.test(normalized))
    return false; if (validateStrictPathHeuristic(normalized))
    return false; return true; }
function extractTaskflowDeliverables(taskDocument) { const explicit = uniqueSorted(extractTaskStringList(taskDocument, 'deliverables').filter(isCanonicalTaskflowDeliverableCandidate)); if (explicit.some((entry) => !entry.startsWith('.atm/')))
    return explicit; const scopePaths = extractTaskStringList(taskDocument, 'scopePaths'); return uniqueSorted([...explicit, ...scopePaths.filter((entry) => isCanonicalTaskflowDeliverableCandidate(entry) && !entry.startsWith('.atm/'))]); }
function sourcePlanPathOf(taskDocument) { const source = taskDocument.source; if (!source || typeof source !== 'object' || Array.isArray(source))
    return null; const planPath = source.planPath; return typeof planPath === 'string' && planPath.trim() ? planPath.trim() : null; }
function taskflowPathMatches(filePath, declaredPath) { return isPathAllowedByScope(filePath, [declaredPath]); }
function buildScopeAmendmentProposal(input) {
    const candidateFiles = uniqueSorted(input.candidateFiles);
    if (candidateFiles.length === 0) {
        return { required: false, candidateFiles, reason: null, remediationCommand: null, humanReviewRequired: false, notes: [] };
    }
    const planPath = sourcePlanPathOf(input.taskDocument);
    const remediationCommand = planPath ? `node atm.mjs tasks import --from ${quoteCliValue(planPath)} --write --force --json`
        : `node atm.mjs tasks scope add --task ${input.taskId} --actor ${input.actorId ?? '<actor>'} --add ${candidateFiles.join(',')} --json`;
    return { required: true, candidateFiles, reason: input.reason ?? 'Dirty files overlap the task scope but are not justified by deliverables and targetAllowedFiles.', remediationCommand, humanReviewRequired: true, notes: [
            'Do not restore, checkout, clean, or delete another agent active work to satisfy closeout.', 'Repair the governed task metadata or direction lock, rerun taskflow close --dry-run, then close through taskflow close --write.', 'The CLI-computed bundle remains authoritative; LLM review may flag omissions but must not append files ad hoc.'
        ] };
}
function getDirtyFiles(cwd) {
    const records = nulPaths(candidateGit(cwd, ['status', '--porcelain=v1', '-z', '-uall']));
    const files = [];
    for (let i = 0; i < records.length; i++) {
        const record = records[i];
        const file = record.slice(3);
        if (!file.endsWith('/'))
            files.push(file);
        if (/^[RC]|^.[RC]/.test(record.slice(0, 2)))
            i++;
    }
    return uniqueSorted(files);
}
function isTrackedGitFile(cwd, file) { return tryGitScalar(cwd, ['ls-files', '--error-unmatch', '--', file]) === file; }
function listExplicitTaskFiles(taskDocument, key) { const container = taskDocument[key]; if (!container || typeof container !== 'object' || Array.isArray(container))
    return []; const files = container.files ?? container.allowedFiles; return Array.isArray(files) ? files.filter((file) => typeof file === 'string').map(normalizeTaskflowRelativePath) : []; }
function listAuthorizedDirtyActorRegistryFiles(input) { const actorRegistry = '.atm/catalog/registry/actors.json'; const authority = resolveCandidateAttributionAuthority({ cwd: input.repoRoot, taskId: input.taskId, actorId: input.actorId }, [actorRegistry]); return input.dirtyFiles.includes(actorRegistry) && isTrackedGitFile(input.repoRoot, actorRegistry) && authority.ok ? [actorRegistry] : []; }
function getHistoricalCommittedFiles(cwd, refs) {
    const files = [];
    for (const ref of refs) {
        if (!ref)
            continue;
        const commitSha = tryGitScalar(cwd, ['rev-parse', '--verify', `${ref}^{commit}`]);
        if (!commitSha)
            continue;
        const output = tryGitScalar(cwd, ['show', '--pretty=format:', '--name-only', commitSha, '--']) ?? '';
        for (const line of output.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (trimmed)
                files.push(trimmed.replace(/\\/g, '/'));
        }
    }
    return [...new Set(files)];
}
export function readStagedFiles(repoRoot) { return uniqueSorted(nulPaths(candidateGit(repoRoot, ['diff', '--cached', '--no-renames', '--name-only', '-z']))); }
function existingBundleFiles(repo) {
    if (!repo.repoRoot)
        return [];
    return resolveCandidateFiles(repo.repoRoot, repo.stageFiles, { declaredPaths: repo.declaredPaths });
}
function isSameRepoBundle(bundle) { if (!bundle.targetRepo.repoRoot || !bundle.planningRepo.repoRoot)
    return false; return path.resolve(bundle.targetRepo.repoRoot) === path.resolve(bundle.planningRepo.repoRoot); }
function buildSharedRepoBundle(repoRoot, stageFiles, declaredPaths = []) { return { repoRoot, declaredPaths, stageFiles: uniqueSorted(stageFiles), commitMessage: '', commitCommand: '', commitSha: null, status: 'uncomputed' }; }
function buildIndexIsolation(repo, stagedFiles, taskId) {
    const preStagedFiles = uniqueSorted(stagedFiles);
    const ownership = repo.repoRoot ? inspectGitIndexOwnership({ cwd: repo.repoRoot, taskId: taskId ?? null, stagedFiles: preStagedFiles })
        : inspectGitIndexOwnership({ cwd: process.cwd(), taskId: taskId ?? null, stagedFiles: preStagedFiles });
    const expectedStageFiles = uniqueSorted([...existingBundleFiles(repo), ...ownership.entries.filter((entry) => entry.ownership === 'current-task-owned').map((entry) => entry.path)]);
    const expected = new Set(expectedStageFiles);
    const unexpectedStagedFiles = preStagedFiles.filter((file) => !expected.has(file));
    return { verified: unexpectedStagedFiles.length === 0, expectedStageFiles, preStagedFiles, unexpectedStagedFiles, indexLease: buildGitIndexLeaseParkPlan({ report: ownership, expectedStageFiles, leaseId: taskId ? `close-index-${taskId}` : null }) };
}
function verifyRepoIndexIsolation(repo, phase, strict = true, taskId) {
    if (!repo.repoRoot)
        return repo;
    const isolation = buildIndexIsolation(repo, readStagedFiles(repo.repoRoot), taskId);
    const nextRepo = { ...repo, indexIsolation: isolation };
    if (strict && !isolation.verified) {
        const restoreCommand = isolation.unexpectedStagedFiles.length > 0
            ? `node atm.mjs git lease stage-override --task <task-id> --actor <actor-id> --paths ${isolation.unexpectedStagedFiles.map((entry) => JSON.stringify(entry)).join(',')} --reason "<human-approved reason>" --json` : null;
        throw new CliError('ATM_TASKFLOW_CLOSE_INDEX_NOT_ISOLATED', `taskflow close ${phase} index isolation failed; unexpected staged files would be included in the governed commit.`, { exitCode: 1,
            details: { repoRoot: repo.repoRoot, phase, indexIsolation: isolation, restoreCommand, remediation: restoreCommand ? `Unstage unrelated files, then rerun taskflow close: ${restoreCommand}` : 'Unstage unrelated files or commit them separately, then rerun taskflow close.' } });
    }
    return nextRepo;
}
function commitCommandFor(input) {
    if (!input.repoRoot)
        return '';
    if (input.repoKind === 'target') {
        return `node atm.mjs git commit --cwd ${quoteCliValue(input.repoRoot)} --actor ${quoteCliValue(input.actorId ?? '<actor>')} --task ${input.taskId} --message ${quoteCliValue(input.commitMessage)} --auto-stage --json`;
    }
    const messageParts = [input.commitMessage, '',
        `ATM-Actor: ${input.actorId ?? '<actor>'}`, `ATM-Task: ${input.taskId}`, 'ATM-Surface: taskflow-close-planning-bundle'];
    return `git -C ${quoteCliValue(input.repoRoot)} commit -m ${quoteCliValue(messageParts.join('\n'))}`;
}
function extractBackendStageFiles(backendResult) {
    const evidence = backendResult?.evidence;
    if (!evidence)
        return [];
    const files = [];
    for (const key of ['taskPath', 'closurePacketPath', 'transitionPath']) {
        const value = evidence[key];
        if (typeof value === 'string' && value.trim())
            files.push(value);
    }
    const allowedFiles = evidence.closeCommitWindowAllowedFiles;
    if (Array.isArray(allowedFiles)) {
        files.push(...allowedFiles.filter((value) => typeof value === 'string'));
    }
    return files;
}
function resolveHistoricalBatchPath(cwd, batchRef) { const trimmed = batchRef.trim(); if (!trimmed)
    return null; if (path.isAbsolute(trimmed))
    return trimmed; if (trimmed.includes('/') || trimmed.includes('\\'))
    return path.resolve(cwd, trimmed); return path.join(cwd, '.atm', 'history', 'evidence', 'historical-batches', trimmed.endsWith('.json') ? trimmed : `${trimmed}.json`); }
function resolveExistingHistoricalBatchStageFile(cwd, batchRef) { if (!batchRef)
    return null; const batchPath = resolveHistoricalBatchPath(cwd, batchRef); if (!batchPath || !existsSync(batchPath))
    return null; return normalizeRepoRelativePath(cwd, batchPath); }
function resolvePlanningPath(cwd, planningMirrorPath) { return resolvePlanningPathFromStored(cwd, planningMirrorPath); }
export function isDeferrableGovernanceDirtyFile(filePath, taskId) {
    const normalized = filePath.replace(/\\/g, '/').toLowerCase();
    if (normalized === '.atm/history/evidence/git-head.jsonl')
        return true;
    if (!taskId)
        return false;
    const taskLower = taskId.trim().toLowerCase();
    if (!taskLower)
        return false;
    return normalized === `.atm/history/evidence/${taskLower}.bundle-manifest.json`;
}
function listUnstagedDirtyFiles(repoRoot) {
    const output = tryGitScalar(repoRoot, ['diff', '--name-only']) ?? '';
    return uniqueSorted(output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
}
export function deferGovernanceDirtyFiles(repoRoot, requested, taskId) {
    const report = { schemaId: 'atm.deferredGovernanceDirty.v1', requested, files: [], restored: false, skippedMissingSnapshots: [] };
    if (!requested)
        return report;
    const candidates = listUnstagedDirtyFiles(repoRoot).filter((file) => isDeferrableGovernanceDirtyFile(file, taskId));
    if (candidates.length === 0) {
        report.restored = true;
        return report;
    }
    const snapshotRoot = path.join(repoRoot, '.atm', 'runtime', 'snapshots');
    mkdirSync(snapshotRoot, { recursive: true });
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    for (const file of candidates) {
        const absolutePath = path.join(repoRoot, file);
        const content = existsSync(absolutePath) ? readFileSync(absolutePath, 'utf8') : '';
        const snapshotPath = path.join(snapshotRoot, `close-window-governance-dirty-${timestamp}-${file.replace(/[\\/]/g, '__')}.json`);
        persistCloseMetadata(snapshotPath, `${JSON.stringify({ schemaId: 'atm.closeWindowGovernanceDirtySnapshot.v1', file, originalSha256: sha256Text(content), content,
            createdAt: new Date().toISOString(), restoredAt: null }, null, 2)}\n`);
        runGitOrThrow(repoRoot, ['restore', '--worktree', '--', file]);
        report.files.push({ file, snapshotPath: normalizeRepoRelativePath(repoRoot, snapshotPath), originalSha256: sha256Text(content), restoredAt: null });
    }
    return report;
}
export function restoreDeferredGovernanceDirtyFiles(repoRoot, report) {
    if (report.restored || report.files.length === 0) {
        return { ...report, restored: true, skippedMissingSnapshots: report.skippedMissingSnapshots ?? [] };
    }
    const restoredAt = new Date().toISOString();
    const skippedMissingSnapshots = [];
    const files = report.files.map((entry) => {
        const snapshotPath = path.join(repoRoot, entry.snapshotPath);
        if (!existsSync(snapshotPath)) {
            skippedMissingSnapshots.push(entry.snapshotPath);
            return { ...entry, skipReason: 'snapshot-missing' };
        }
        const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
        const file = typeof snapshot.file === 'string' ? snapshot.file : entry.file;
        const content = typeof snapshot.content === 'string' ? snapshot.content : '';
        const absolutePath = path.join(repoRoot, file);
        const currentContent = existsSync(absolutePath) ? readFileSync(absolutePath, 'utf8') : null;
        let matchesHead = false;
        try {
            execFileSync('git', ['diff', '--quiet', '--', file], { cwd: repoRoot, stdio: 'ignore' });
            matchesHead = true;
        }
        catch { }
        if (currentContent !== null && !matchesHead) {
            persistCloseMetadata(snapshotPath, `${JSON.stringify({ ...snapshot, restoredAt: null, skipReason: 'newer-content-preserved' }, null, 2)}\n`);
            return { ...entry, restoredAt: null, skipReason: 'newer-content-preserved' };
        }
        mkdirSync(path.dirname(absolutePath), { recursive: true });
        persistCloseMetadata(absolutePath, content);
        persistCloseMetadata(snapshotPath, `${JSON.stringify({ ...snapshot, restoredAt }, null, 2)}\n`);
        return { ...entry, restoredAt, skipReason: null };
    });
    return { ...report, files, restored: true, skippedMissingSnapshots };
}
export function buildTaskflowCommitBundle(input) {
    const targetRepoRoot = path.resolve(input.cwd);
    let taskDocument = {};
    try {
        const loaded = loadTaskDocumentOrThrow(targetRepoRoot, input.taskId);
        taskDocument = loaded.taskDocument;
    }
    catch { }
    const runnerReceiptPath = path.join(targetRepoRoot, '.atm', 'history', 'evidence', `${input.taskId}.runner-sync-receipt.json`);
    const runnerReceipt = existsSync(runnerReceiptPath) ? (() => { try {
        const parsed = JSON.parse(readFileSync(runnerReceiptPath, 'utf8'));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    }
    catch {
        return null;
    } })() : null;
    const runnerPublicationHandoff = resolveRunnerPublicationCloseHandoff({ taskId: input.taskId, receipt: runnerReceipt, cwd: targetRepoRoot });
    const runnerPublicationFiles = runnerPublicationHandoff.ok ? runnerPublicationHandoff.stageFiles : [];
    const deliverables = extractTaskflowDeliverables(taskDocument);
    const scopePaths = extractTaskStringList(taskDocument, 'scopePaths');
    const targetAllowedFiles = extractTaskStringList(taskDocument, 'targetAllowedFiles');
    const effectiveRuntimeDeliverables = [...resolveTaskflowEffectiveDeliverables(targetRepoRoot, input.taskId, taskDocument)];
    const declaredIgnoredScope = extractTaskStringList(taskDocument, 'deliverables');
    const dirtyFiles = uniqueSorted([...getDirtyFiles(targetRepoRoot), ...listTaskDeclaredIgnoredWorktreeFiles(targetRepoRoot, declaredIgnoredScope).filter((file) => !file.startsWith('.atm/'))]);
    const historicalCommitted = getHistoricalCommittedFiles(targetRepoRoot, input.historicalDeliveryRefs ?? []);
    const historicalCloseback = historicalCommitted.length > 0;
    const historyOnlyCloseback = historicalCloseback && isHistoricalEvidenceOnlyScope(scopePaths);
    let allowed = uniqueSorted([...targetAllowedFiles, ...resolveTaskflowDeclaredFiles(targetRepoRoot, input.taskId, taskDocument).filter(isTaskflowDeliverableEligiblePath)]);
    if (allowed.length === 0) {
        allowed = scopePaths;
    }
    const targetDeliveryFiles = [];
    const historicalBatchStageFile = resolveExistingHistoricalBatchStageFile(targetRepoRoot, input.historicalBatchRef);
    const backendGovernanceFiles = [...listCurrentTaskGovernanceFiles(targetRepoRoot, input.taskId), ...listCurrentTaskCloseEvidenceFiles(targetRepoRoot, input.taskId), ...(input.backendResult ? extractBackendStageFiles(input.backendResult) : []),
        ...listTaskOwnedProtectedOverrideAuditFiles(targetRepoRoot, input.taskId)];
    const targetGovernanceFiles = uniqueSorted([...(historicalBatchStageFile ? [historicalBatchStageFile] : []), ...backendGovernanceFiles, ...listAuthorizedDirtyActorRegistryFiles({ repoRoot: targetRepoRoot, taskId: input.taskId, actorId: input.actorId, dirtyFiles }), taskflowSealManifestPath(input.taskId)]);
    const excludedDirtyFiles = [];
    const excludedReasons = {};
    const scopeAmendmentCandidateFiles = [];
    let metadataFailClosed = false;
    let failClosedReason = null;
    if (deliverables.length === 0 && !historyOnlyCloseback) {
        metadataFailClosed = true;
        failClosedReason = 'Task metadata error: "deliverables" list is empty or missing.';
    }
    const directoryExpansion = expandDirectoryDeliverableDeclarations(targetRepoRoot, deliverables);
    if (!directoryExpansion.ok) {
        metadataFailClosed = true;
        failClosedReason = directoryExpansion.failClosedReason;
    }
    const effectiveDeliverables = uniqueSorted([...(directoryExpansion.ok ? directoryExpansion.effectiveDeliverables : deliverables), ...effectiveRuntimeDeliverables]);
    const planningForScope = resolvePlanningPath(targetRepoRoot, input.planningMirrorPath);
    const planningOwnedDeliverables = new Set(resolveTaskflowPlanningOwnedDeliverables({ cwd: targetRepoRoot, taskDocument, planningRepoRoot: planningForScope.repoRoot, planningRelativePaths: planningForScope.relativePath ? [planningForScope.relativePath, ...(input.extraPlanningStageFiles ?? [])] : [], candidateDeliverables: effectiveDeliverables }));
    for (const del of effectiveDeliverables) {
        const isAllowed = allowed.some((all) => taskflowPathMatches(del, all)) || planningOwnedDeliverables.has(normalizeTaskflowRelativePath(del));
        if (!isAllowed) {
            metadataFailClosed = true;
            failClosedReason = `Task metadata error: declared deliverable "${del}" falls outside active direction lock / targetAllowedFiles.`;
        }
    }
    const hasPlanningFile = effectiveDeliverables.some((del) => del.startsWith('docs/tasks/') || del.endsWith('.task.md'));
    const hasTargetFile = effectiveDeliverables.some((del) => !del.startsWith('docs/tasks/') && !del.endsWith('.task.md'));
    if (!input.planningAuthorityDeliveryOk && hasPlanningFile && hasTargetFile) {
        metadataFailClosed = true;
        failClosedReason = 'Task metadata error: deliverables contain mixed planning-path and target-path declarations.';
    }
    for (const file of dirtyFiles) {
        if (planningOwnedDeliverables.has(file) || (file.startsWith('.atm/') && !(isTaskflowDeliverableEligiblePath(file) && (effectiveDeliverables.some((del) => taskflowPathMatches(file, del)) || scopePaths.some((sp) => normalizeTaskflowRelativePath(sp) === file)))))
            continue;
        const inScope = scopePaths.some((sp) => taskflowPathMatches(file, sp));
        const isDeclared = effectiveDeliverables.some((del) => taskflowPathMatches(file, del));
        const isExplicitlyDeclaredFile = effectiveDeliverables.some((del) => normalizeTaskflowRelativePath(del) === file);
        const isAllowed = allowed.some((all) => taskflowPathMatches(file, all));
        if (historicalCloseback && isTaskflowScratchBackupFile(file) && !isExplicitlyDeclaredFile) {
            excludedDirtyFiles.push(file);
            excludedReasons[file] = inScope ? 'scratch/backup file inside broad scope; excluded as advisory residue during historical closeback' : 'scratch/backup file outside task scope; excluded from governed bundle and must be left untouched';
        }
        else if (isDeclared && isAllowed) {
            targetDeliveryFiles.push(file);
        }
        else {
            excludedDirtyFiles.push(file);
            if (inScope) {
                if (historicalCloseback) {
                    excludedReasons[file] = 'inside scope but outside declared deliverables; excluded as advisory residue during historical closeback';
                }
                else {
                    scopeAmendmentCandidateFiles.push(file);
                    metadataFailClosed = true;
                    failClosedReason = `Scope amendment required: dirty file "${file}" is inside task scope but is not declared in deliverables and targetAllowedFiles.`;
                    excludedReasons[file] = 'inside scope but not declared/allowed (fail-closed trigger)';
                }
            }
            else {
                excludedReasons[file] = 'outside task scope; excluded from governed bundle and must be left untouched';
            }
        }
    }
    const scopeAmendment = buildScopeAmendmentProposal({ taskId: input.taskId, actorId: input.actorId, taskDocument, candidateFiles: scopeAmendmentCandidateFiles, reason: failClosedReason });
    const finalDeliveryFiles = targetDeliveryFiles.filter((file) => !historicalCommitted.some((h) => taskflowPathMatches(file, h)));
    const lineBudgetReport = inspectTouchedPhysicalLineBudget(targetRepoRoot, finalDeliveryFiles, { taskId: input.taskId, actorId: input.actorId, gate: 'taskflow-close' });
    if (!lineBudgetReport.ok) {
        metadataFailClosed = true;
        failClosedReason = `Touched-file physical line budget failed: ${lineBudgetReport.hardViolations.map((entry) => `${entry.file}:${entry.lines}`).join(', ')}. Reproduce: ${lineBudgetReport.reproduceCommand}`;
    }
    const declaredPaths = uniqueSorted([...extractTaskStringList(taskDocument, 'deliverables').filter((file) => scopePaths.some((scope) => taskflowPathMatches(file, scope)) && allowed.some((scope) => taskflowPathMatches(file, scope))), ...targetGovernanceFiles]);
    const targetStageFiles = uniqueSorted([...resolveCandidateFiles(targetRepoRoot, [...finalDeliveryFiles, ...targetGovernanceFiles, ...runnerPublicationFiles], { declaredPaths, readOnlyPaths: extractTaskStringList(taskDocument, 'planningReadOnlyPaths') }), ...targetGovernanceFiles]);
    const planning = resolvePlanningPath(targetRepoRoot, input.planningMirrorPath);
    const planningStageFiles = planning.repoRoot && planning.relativePath ? uniqueSorted([planning.relativePath,
        ...(input.extraPlanningStageFiles ?? []), ...(input.rosterIndexPath ? [normalizeRepoRelativePath(planning.repoRoot, path.isAbsolute(input.rosterIndexPath) ? input.rosterIndexPath : path.resolve(planning.repoRoot, input.rosterIndexPath))] : [])]) : [];
    const targetMessage = buildTaskflowCommitMessage('target', { taskId: input.taskId });
    const planningMessage = buildTaskflowCommitMessage('planning', { taskId: input.taskId });
    const failClosed = metadataFailClosed || targetStageFiles.length === 0 || !planning.repoRoot || planningStageFiles.length === 0;
    const sealAndCommitReceipt = buildSealAndCommitReceipt({ taskId: input.taskId, actorId: input.actorId, targetRepoRoot, targetStageFiles, planningRepoRoot: planning.repoRoot, planningStageFiles,
        historicalDeliveryRefs: input.historicalDeliveryRefs ?? [], historicalBatchRef: input.historicalBatchRef ?? null });
    return { schemaId: 'atm.taskflowGovernedCommitBundle.v1', taskId: input.taskId, actorId: input.actorId, targetRepo: { repoRoot: targetRepoRoot, stageFiles: targetStageFiles, declaredPaths, commitMessage: targetMessage, commitCommand: commitCommandFor({ repoRoot: targetRepoRoot, taskId: input.taskId,
                actorId: input.actorId, commitMessage: targetMessage, repoKind: 'target' }), commitSha: null, status: input.commitMode === 'dry-run' ? 'preview' : 'uncomputed', reason: failClosedReason || (targetStageFiles.length > 0 ? null : 'target close artifact paths could not be computed') }, planningRepo: { repoRoot: planning.repoRoot, stageFiles: planningStageFiles, commitMessage: planningMessage,
            commitCommand: commitCommandFor({ repoRoot: planning.repoRoot, taskId: input.taskId, actorId: input.actorId, commitMessage: planningMessage, repoKind: 'planning' }), commitSha: null, status: input.commitMode === 'dry-run' ? 'preview' : 'uncomputed', reason: planning.reason, stageFileContents: input.planningStageContent }, commitMode: input.commitMode, failClosed, recoveryCommand: null, targetDeliveryFiles: finalDeliveryFiles.filter((file) => targetStageFiles.includes(file)), targetGovernanceFiles,
        planningFiles: planningStageFiles, excludedDirtyFiles, excludedReasons, scopeAmendment, sealAndCommitReceipt };
}
function isTaskflowScratchBackupFile(file) {
    const normalized = normalizeTaskflowRelativePath(file).toLowerCase();
    return normalized.endsWith('.bak') || normalized.endsWith('.backup') || normalized.endsWith('.orig') || normalized.endsWith('.tmp') || normalized.includes('/.tmp/')
        || normalized.includes('/tmp/');
}
export function assertCommitBundleReady(bundle) { if (bundle.failClosed || !bundle.targetRepo.repoRoot || !bundle.planningRepo.repoRoot) {
    throw new CliError('ATM_TASKFLOW_CLOSE_COMMIT_BUNDLE_INCOMPLETE', 'taskflow close cannot compute the dual-repo governed commit bundle.', { exitCode: 1, details: { governedCommitBundle: bundle } });
} }
export function reconcileTeamContributionCompositionWithCommitBundle(bundle, composition) {
    const finalTreeFiles = composition.finalTree.files.map((file) => file.path);
    const targetDeliveryFiles = uniqueSorted([...bundle.targetDeliveryFiles, ...finalTreeFiles]);
    const targetStageFiles = uniqueSorted([
        ...bundle.targetRepo.stageFiles, ...targetDeliveryFiles, ...bundle.targetGovernanceFiles
    ]);
    const scopeAmendment = composition.scopeExpansion.required ? { ...bundle.scopeAmendment, required: true, candidateFiles: uniqueSorted([...bundle.scopeAmendment.candidateFiles, ...composition.scopeExpansion.candidateFiles]), reason: composition.scopeExpansion.reason, humanReviewRequired: true, notes: uniqueSorted([
            ...bundle.scopeAmendment.notes, 'Team contribution composer owns scope expansion reconciliation; worker manifests do not transfer file ownership in flight.'
        ]) } : bundle.scopeAmendment;
    const reason = composition.conflicts.length > 0 ? `Team contribution conflict: ${composition.conflicts.map((conflict) => conflict.path).join(', ')}` : composition.scopeExpansion.reason ?? bundle.targetRepo.reason ?? null;
    return {
        ...bundle, failClosed: bundle.failClosed || composition.failClosed, targetDeliveryFiles, targetRepo: { ...bundle.targetRepo, stageFiles: targetStageFiles, reason }, scopeAmendment
    };
}
function refreshSealAndCommitReceipt(bundle) {
    const receipt = buildSealAndCommitReceipt({ taskId: bundle.taskId, actorId: bundle.actorId,
        targetRepoRoot: bundle.targetRepo.repoRoot, targetStageFiles: bundle.targetRepo.stageFiles, planningRepoRoot: bundle.planningRepo.repoRoot, planningStageFiles: bundle.planningRepo.stageFiles, historicalDeliveryRefs: bundle.sealAndCommitReceipt.historicalDeliveryRefs, historicalBatchRef: bundle.sealAndCommitReceipt.historicalBatchRef });
    return { ...bundle,
        sealAndCommitReceipt: writeSealAndCommitReceipt(bundle.targetRepo.repoRoot, receipt) };
}
function stageRepoBundle(repo, taskId) {
    if (repo.repoRoot && taskId) {
        assertCloseWindowStagingAllowed({ cwd: repo.repoRoot, taskId, operation: 'taskflow close bundle staging' });
    }
    if (!repo.repoRoot || repo.stageFiles.length === 0) {
        return { ...repo, status: 'uncomputed' };
    }
    const existingFiles = existingBundleFiles(repo);
    if (existingFiles.length === 0) {
        return { ...repo, stageFiles: existingFiles, status: 'skipped', reason: 'no existing bundle files to stage', indexIsolation: buildIndexIsolation(repo, readStagedFiles(repo.repoRoot), taskId) };
    }
    stageGitPathspecs(repo.repoRoot, existingFiles, undefined, repo.declaredPaths);
    return { ...repo, stageFiles: existingFiles, status: 'staged' };
}
function commitRepoWithTaskScopedIndexLease(input) { executeTaskScopedCommitTransaction({ taskId: input.taskId, leaseId: input.leaseId, foreignEntries: input.indexLease.parkEntries.map((entry) => ({ path: entry.path, mode: String(entry.stagedMode ?? ''), blobId: String(entry.stagedBlobId ?? '') })) }, { park: () => { parkGitIndexLease(input.repoRoot, input.indexLease); }, commitCurrentTaskBundle: () => { input.commit(); return null; }, restore: () => { restoreGitIndexLease(input.repoRoot, input.indexLease); }, recordRestoreFailure: (failure) => { recordGitIndexRestoreFailure(input.repoRoot, failure); } }); }
async function commitTaskflowBundle(input) {
    const targetStageFiles = existingBundleFiles(input.bundle.targetRepo);
    const targetPreStagedFiles = input.bundle.targetRepo.repoRoot ? readStagedFiles(input.bundle.targetRepo.repoRoot) : [];
    const targetPreflight = input.bundle.targetRepo.repoRoot ? buildIndexIsolation(input.bundle.targetRepo, targetPreStagedFiles, input.taskId) : null;
    const laneSessionId = input.bundle.targetRepo.repoRoot ? resolveTaskflowCommitLaneSessionId({ repoRoot: input.bundle.targetRepo.repoRoot, actorId: input.actorId, taskId: input.taskId }) : null;
    if (input.bundle.targetRepo.repoRoot && targetPreflight) {
        commitRepoWithTaskScopedIndexLease({ repoRoot: input.bundle.targetRepo.repoRoot, taskId: input.taskId, leaseId: targetPreflight.indexLease.leaseId, indexLease: targetPreflight.indexLease, commit: () => commitRepoWithTemporaryIndex({ repoRoot: input.bundle.targetRepo.repoRoot ?? '', stageFiles: targetStageFiles,
                args: ['commit', '-m', appendSealTrailers(input.bundle.targetRepo.commitMessage, input.bundle.sealAndCommitReceipt, 'target', laneSessionId)], actorId: input.actorId, taskId: input.taskId, laneSessionId, declaredPaths: input.bundle.targetRepo.declaredPaths, stageFileContents: input.bundle.targetRepo.stageFileContents }) });
    }
    const targetCommitSha = input.bundle.targetRepo.repoRoot
        ? tryGitScalar(input.bundle.targetRepo.repoRoot, ['rev-parse', '--verify', 'HEAD']) : null;
    let targetRepo = { ...input.bundle.targetRepo, commitSha: targetCommitSha, status: 'committed', indexIsolation: targetPreflight ?? input.bundle.targetRepo.indexIsolation };
    let planningRepo = input.bundle.planningRepo;
    try {
        if (!planningRepo.repoRoot) {
            throw new Error('planning repo root missing');
        }
        const planningRepoRoot = planningRepo.repoRoot;
        const planningStageFiles = existingBundleFiles(planningRepo);
        const planningPreStagedFiles = readStagedFiles(planningRepoRoot);
        const planningPreflight = buildIndexIsolation(planningRepo, planningPreStagedFiles, input.taskId);
        const planningMessage = [
            appendSealTrailers(planningRepo.commitMessage, input.bundle.sealAndCommitReceipt, 'planning', laneSessionId), '', `ATM-Actor: ${input.actorId}`, `ATM-Task: ${input.taskId}`, 'ATM-Surface: taskflow-close-planning-bundle'
        ].join('\n');
        commitRepoWithTaskScopedIndexLease({ repoRoot: planningRepoRoot, taskId: input.taskId, leaseId: planningPreflight.indexLease.leaseId, indexLease: planningPreflight.indexLease, commit: () => commitRepoWithTemporaryIndex({ repoRoot: planningRepoRoot, stageFiles: planningStageFiles, args: ['commit', '-m', planningMessage], actorId: input.actorId, taskId: input.taskId, laneSessionId, declaredPaths: planningRepo.stageFiles, stageFileContents: planningRepo.stageFileContents }) });
        planningRepo = { ...planningRepo, commitSha: tryGitScalar(planningRepoRoot, ['rev-parse', '--verify', 'HEAD']), status: 'committed', indexIsolation: planningPreflight };
    }
    catch (error) {
        planningRepo = { ...planningRepo, status: 'failed', reason: error instanceof Error ? error.message : String(error) };
        targetRepo = { ...targetRepo, status: 'committed' };
        return { ...input.bundle, targetRepo, planningRepo, failClosed: true, recoveryCommand: 'Planning repo commit failed after target repo governance commit succeeded. Inspect planning repo status and reconcile manually.' };
    }
    return { ...input.bundle, targetRepo, planningRepo, failClosed: false, recoveryCommand: null };
}
export function commitRepoWithTemporaryIndex(input) {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), 'atm-taskflow-commit-index-'));
    const tempIndexFile = path.join(tempDir, 'index');
    const identity = input.actorId ? resolveActorGitIdentityForCommit(input.repoRoot, input.actorId) : null;
    if (identity && 'warning' in identity)
        process.stderr.write(`[atm] ${identity.warning}
`);
    const laneSessionId = input.laneSessionId ?? resolveTaskflowCommitLaneSessionId({ repoRoot: input.repoRoot, actorId: input.actorId, taskId: input.taskId });
    const env = { ...process.env,
        GIT_INDEX_FILE: tempIndexFile, ...(input.actorId ? { ATM_COMMIT_ACTOR_ID: input.actorId } : {}), ...(input.taskId ? { ATM_COMMIT_TASK_ID: input.taskId } : {}), ...(laneSessionId ? { ATM_COMMIT_LANE_SESSION_ID: laneSessionId } : {}), ...(identity?.gitName ? { GIT_AUTHOR_NAME: identity.gitName, GIT_COMMITTER_NAME: identity.gitName } : {}), ...(identity?.gitEmail ? { GIT_AUTHOR_EMAIL: identity.gitEmail, GIT_COMMITTER_EMAIL: identity.gitEmail } : {}) };
    try {
        runGitWithEnv(input.repoRoot, ['read-tree', 'HEAD'], env);
        if (input.stageFiles.length > 0) {
            stageGitPathspecs(input.repoRoot, input.stageFiles, env, input.declaredPaths);
        }
        if (input.stageFileContents)
            stageGitFileContents(input.repoRoot, input.stageFileContents, env);
        const closeWindowLock = input.taskId ? readCloseWindowStagedIndexLockReport(input.repoRoot) : null;
        const isGovernanceFollowUp = Boolean(input.taskId && closeWindowLock?.status === 'active' && closeWindowLock.taskId === input.taskId && isImmediateTaskflowDeliveryParent(input.repoRoot, input.taskId) && input.stageFiles.some((filePath) => filePath === `.atm/history/tasks/${input.taskId}.json` || filePath === `.atm/history/evidence/${input.taskId}.bundle-manifest.json`));
        if (isGovernanceFollowUp && input.taskId && input.actorId && closeWindowLock) {
            const invocationNonce = randomUUID();
            env.ATM_CLOSE_TRANSACTION_RECEIPT_NONCE = invocationNonce;
            env.ATM_CLOSE_TRANSACTION_RECEIPT_SURFACE = 'taskflow-close-governance-followup';
            issueCloseTransactionHookReceipt({ root: input.repoRoot, taskId: input.taskId, actorId: input.actorId, invocationNonce, closeWindowLock, stageFiles: input.stageFiles, parentHead: tryGitScalar(input.repoRoot, ['rev-parse', '--verify', 'HEAD']) ?? '' });
        }
        assertFinalCandidateIndex(input.repoRoot, env, { declaredPaths: input.declaredPaths });
        assertTaskflowGitAuthor(input.repoRoot, input.actorId);
        runGitWithEnv(input.repoRoot, input.args, env);
        if (input.stageFiles.length > 0) {
            for (const chunk of chunkGitPathspecs(input.stageFiles)) {
                candidateGit(input.repoRoot, ['reset', '--quiet', '--', ...chunk]);
            }
        }
    }
    finally {
        rmSync(tempDir, { recursive: true, force: true });
    }
}
export async function commitTaskflowDeliveryFiles(input) {
    const repoRoot = input.bundle.targetRepo.repoRoot;
    const deliveryPrerequisiteGovernanceFiles = input.bundle.targetGovernanceFiles.filter((file) => file === '.atm/catalog/registry/actors.json');
    const stageFiles = uniqueSorted([...input.bundle.targetDeliveryFiles, ...deliveryPrerequisiteGovernanceFiles]);
    if (!repoRoot || stageFiles.length === 0) {
        return null;
    }
    const deliveryBundle = { repoRoot, stageFiles, commitMessage: `chore(taskflow): deliver ${input.taskId} source bundle`, commitCommand: commitCommandFor({ repoRoot, actorId: input.actorId, taskId: input.taskId, commitMessage: `chore(taskflow): deliver ${input.taskId} source bundle`, repoKind: 'target' }), commitSha: null, status: 'uncomputed' };
    // Delivery commits use an isolated temporary index below.  Foreign live-index
    // entries are therefore neither inputs nor outputs of this transaction; require
    // ownership evidence for parking/restoration, but never demand an empty shared
    // index before constructing the private candidate.
    const preflight = verifyRepoIndexIsolation(deliveryBundle, 'pre-stage', false, input.taskId);
    const indexLease = preflight.indexIsolation?.indexLease ?? buildIndexIsolation(preflight, readStagedFiles(repoRoot), input.taskId).indexLease;
    const laneSessionId = resolveTaskflowCommitLaneSessionId({ repoRoot, actorId: input.actorId, taskId: input.taskId });
    commitRepoWithTaskScopedIndexLease({ repoRoot, taskId: input.taskId, leaseId: indexLease.leaseId, indexLease, commit: () => commitRepoWithTemporaryIndex({ repoRoot, stageFiles, args: ['commit', '-m', appendSealTrailers(deliveryBundle.commitMessage, input.bundle.sealAndCommitReceipt, 'target', laneSessionId)], actorId: input.actorId, taskId: input.taskId, laneSessionId, declaredPaths: input.bundle.targetRepo.declaredPaths }) });
    const commitSha = tryGitScalar(repoRoot, ['rev-parse', '--verify', 'HEAD']);
    return { repoRoot, stageFiles, commitMessage: deliveryBundle.commitMessage, commitSha, status: 'committed' };
}
export async function finalizeTaskflowCommitBundle(input) {
    assertCommitBundleReady(input.bundle);
    const sealedInputBundle = input.bundle.commitMode === 'dry-run' ? input.bundle : refreshSealAndCommitReceipt(input.bundle);
    const mutexRepoRoot = sealedInputBundle.targetRepo.repoRoot ?? sealedInputBundle.planningRepo.repoRoot;
    const strictIsolation = sealedInputBundle.commitMode === 'stage-only';
    const sharedRepoMode = isSameRepoBundle(sealedInputBundle);
    if (sealedInputBundle.commitMode === 'auto-commit' && mutexRepoRoot) {
        return withCloseTransactionMutex({ repoRoot: mutexRepoRoot, taskId: input.taskId, actorId: input.actorId }, () => finalizeTaskflowCommitBundleWithSeal({ bundle: sealedInputBundle, actorId: input.actorId, taskId: input.taskId, strictIsolation, sharedRepoMode }));
    }
    return finalizeTaskflowCommitBundleWithSeal({ bundle: sealedInputBundle, actorId: input.actorId, taskId: input.taskId, strictIsolation, sharedRepoMode });
}
async function finalizeTaskflowCommitBundleWithSeal(input) {
    const sealedInputBundle = input.bundle;
    const strictIsolation = input.strictIsolation;
    const sharedRepoMode = input.sharedRepoMode;
    if (sharedRepoMode) {
        const repoRoot = sealedInputBundle.targetRepo.repoRoot;
        const sharedRepo = buildSharedRepoBundle(repoRoot, [...sealedInputBundle.targetRepo.stageFiles, ...sealedInputBundle.planningRepo.stageFiles], [...(sealedInputBundle.targetRepo.declaredPaths ?? []), ...sealedInputBundle.planningRepo.stageFiles]);
        const preflightShared = verifyRepoIndexIsolation(sharedRepo, 'pre-stage', strictIsolation, input.taskId);
        if (sealedInputBundle.commitMode === 'stage-only') {
            const stagedShared = verifyRepoIndexIsolation(stageRepoBundle(preflightShared, input.taskId), 'post-stage', true, input.taskId);
            return { ...sealedInputBundle, targetRepo: { ...sealedInputBundle.targetRepo, status: stagedShared.status,
                    indexIsolation: stagedShared.indexIsolation }, planningRepo: { ...sealedInputBundle.planningRepo, status: stagedShared.status, indexIsolation: stagedShared.indexIsolation } };
        }
        const sharedStageFiles = existingBundleFiles(preflightShared);
        const laneSessionId = resolveTaskflowCommitLaneSessionId({ repoRoot, actorId: input.actorId, taskId: input.taskId });
        const preStagedFiles = readStagedFiles(repoRoot);
        const sharedIndexIsolation = buildIndexIsolation(preflightShared, preStagedFiles, input.taskId);
        const sharedMessage = [appendSealTrailers(sealedInputBundle.targetRepo.commitMessage, sealedInputBundle.sealAndCommitReceipt, 'shared', laneSessionId), '', `ATM-Actor: ${input.actorId}`, `ATM-Task: ${input.taskId}`, 'ATM-Surface: taskflow-close-shared-repo-bundle', `ATM-Planning-Commit-Message: ${sealedInputBundle.planningRepo.commitMessage}`].join('\n');
        commitRepoWithTaskScopedIndexLease({ repoRoot, taskId: input.taskId, leaseId: sharedIndexIsolation.indexLease.leaseId, indexLease: sharedIndexIsolation.indexLease, commit: () => commitRepoWithTemporaryIndex({ repoRoot, stageFiles: sharedStageFiles, args: ['commit', '-m', sharedMessage], actorId: input.actorId, taskId: input.taskId, laneSessionId, declaredPaths: [...(sealedInputBundle.targetRepo.declaredPaths ?? []), ...sealedInputBundle.planningRepo.stageFiles], stageFileContents: sealedInputBundle.planningRepo.stageFileContents }) });
        const commitSha = tryGitScalar(repoRoot, ['rev-parse', '--verify', 'HEAD']);
        return { ...sealedInputBundle, targetRepo: { ...sealedInputBundle.targetRepo, commitSha,
                status: 'committed', indexIsolation: sharedIndexIsolation }, planningRepo: { ...sealedInputBundle.planningRepo, commitSha, status: 'committed', indexIsolation: sharedIndexIsolation }, failClosed: false, recoveryCommand: null };
    }
    const preflightTarget = verifyRepoIndexIsolation(sealedInputBundle.targetRepo, 'pre-stage', strictIsolation, input.taskId);
    const preflightPlanning = verifyRepoIndexIsolation(sealedInputBundle.planningRepo, 'pre-stage', strictIsolation, input.taskId);
    if (sealedInputBundle.commitMode === 'stage-only') {
        const stagedTarget = verifyRepoIndexIsolation(stageRepoBundle(preflightTarget, input.taskId), 'post-stage', true, input.taskId);
        const stagedPlanning = verifyRepoIndexIsolation(stageRepoBundle(preflightPlanning, input.taskId), 'post-stage', true, input.taskId);
        return { ...sealedInputBundle, targetRepo: stagedTarget, planningRepo: stagedPlanning };
    }
    const bundle = { ...sealedInputBundle, targetRepo: preflightTarget, planningRepo: preflightPlanning };
    return commitTaskflowBundle({ bundle, actorId: input.actorId,
        taskId: input.taskId });
}
function persistCloseMetadata(file, content) { assertActiveCloseLease(); writeCloseAtomic(file, content); }
