import { startDetachedClose, queryCloseAttempt, runCloseAttemptWorker } from './close-detach.js';
import { readCloseCandidateAnchor, prepareCloseCandidate, assertCloseCandidate, clearCloseCandidate } from './close-candidate.js';
import { withCloseTransactionMutex, assertActiveCloseLease, activeCloseLeaseIsOwned } from './close-transaction-mutex.js';
import { withCloseClaimRenewal, assertCloseClaimAuthority, pauseCloseClaimRenewal, beginCloseClaimRenewal } from './close-claim-renewal.js';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getCommandSpec } from '../command-specs.js';
import { buildResidueDiagnosisEvidence, generateTaskCard, loadTaskDocumentOrThrow, runTasks, runTasksRosterUpdate } from '../tasks/public-surface.js';
import { authorizeLaneCapability } from '../lane-session/capability-authority.js';
import { describeMissingGitBase } from '../shared/git-base-remediation.js';
import { isFrameworkRepository } from '../bootstrap-taskflow-profile.js';
import { buildTaskflowOpenCommand, collectDelegatedOpenWriteGaps } from './open-command.js';
import { assertClosebackPlanningPathReady, buildCloseBackendArgv, buildClosebackPlan, buildCloseWriteRollbackSnapshot, buildTaskflowCloseDiagnostics, executeCloseWriteCommitPhase, inspectObservedTaskEvidence, resolveClosebackPlanningPath, resolveCloseWriteSupport, capturePlanningCardSnapshot, applyPlanningCardCloseback, resolvePlanningRosterPaths } from './closeback-orchestration.js';
import { buildAutoEvidencePlan, executeAutoEvidencePlan } from '../evidence.js';
import { mapAutoEvidenceCommand } from './auto-evidence-mapper.js';
import { CliError, makeResult, message, parseArgsForCommand, quoteCliValue, relativePathFrom } from '../shared.js';
import { assertTaskflowGitAuthor } from './git-author-guard.js';
import { buildDelegationContract, buildTaskflowOpenDiagnostics, loadProfile, resolveOpenerMode, resolveWriteSupport, BUILTIN_TASKFLOW_OPENER } from './profile-loader.js';
import { canResolveHostOpenerPolicy, resolveHostOpenerPolicyDecision } from './host-opener-policy.js';
import { buildTaskflowClosePreflight, inspectPlanningAuthorityDelivery, preflightBlockersToWriteReadinessBlockers } from './close-preflight.js';
import { withTaskflowOperatorLane } from '../emergency/context.js';
import { isRunnerSyncRequired } from '../framework-development.js';
import { loadRunnerArtifactPolicy, runnerPublicationRequiredByPolicy } from '../../_vendor/core/dist/governance/runner-artifact-policy.js';
import { inspectRunnerSyncAdmission } from '../framework-development/runner-sync-admission.js';
import { buildTaskflowCloseWriteReadinessHint, prioritizeSharedHistoricalDeliveryBlockers } from './write-readiness.js';
import { resolveTaskflowDeclaredFiles } from './task-scope.js';
import { deriveAtmScopeClass } from '../../_vendor/core/dist/broker/atm-core-scope.js';
import { assertCommitBundleReady, buildTaskflowCommitBundle, commitTaskflowDeliveryFiles, deferGovernanceDirtyFiles, finalizeTaskflowCommitBundle, readStagedFiles, restoreDeferredGovernanceDirtyFiles } from './commit-bundle-assembly.js';
import { acquireCloseWindowStagedIndexLock, releaseCloseWindowStagedIndexLock } from '../tasks/close-window-lock.js';
import { readCloseTransactionStatus } from './close-transaction-status.js';
import { resolveRunnerPublicationCloseHandoff } from '../framework-development/runner-publication-close-handoff.js';
import { buildTaskflowRunnerRecoveryArgs } from './runner-recovery-forwarding.js';
import { enqueueTaskflowClosePublication } from './runner-publication-close-queue.js';
import { promoteTeamHandoffArchive, teamHandoffRuntimeDirectory } from '../../_vendor/core/dist/team-runtime/handoff-ledger.js';
import { clearBrokerRuntimeStateForTask } from '../../_vendor/core/dist/broker/lifecycle.js';
import { classifyRunnerAffectingPaths, filterRunnerInputTreeListing, RUNNER_INPUT_TREE_PATHS } from '../../_vendor/core/dist/broker/runner-version-contract.js';
function buildTasksNewCommand(input) {
    const parts = ['node atm.mjs tasks new'];
    if (input.template) {
        parts.push(`--template ${input.template}`);
    }
    if (input.taskId) {
        parts.push(`--task-id ${input.taskId}`);
    }
    if (input.title) {
        parts.push(`--title ${JSON.stringify(input.title)}`);
    }
    if (input.outputPath) {
        parts.push(`--output ${input.outputPath}`);
    }
    return parts.join(' ');
}
function buildRosterSyncCommand(input) { const parts = ['node atm.mjs tasks roster update', `--index ${input.indexPath}`, `--from ${input.fromPath}`]; if (input.dryRun) {
    parts.push('--dry-run');
} parts.push('--json'); return parts.join(' '); }
async function runRosterSyncFollowUp(input) {
    let result = null;
    try {
        result = await runTasksRosterUpdate(['--cwd', input.cwd, '--index', input.indexPath, '--from', input.fromPath]);
    }
    catch (error) {
        const caught = error instanceof Error ? { message: error.message, name: error.name } : { message: String(error), name: 'UnknownError' };
        result = makeResult({ ok: false, command: 'tasks roster update', cwd: input.cwd, mode: 'standalone', messages: [message('error', 'ATM_TASK_ROSTER_SYNC_FOLLOWUP_EXCEPTION', `Roster follow-up command failed before writing: ${caught.message}`, caught)],
            evidence: { indexPath: input.indexPath, fromPath: input.fromPath, followUpCommand: input.command, syncMode: 'follow-up-command', failure: caught } });
    }
    if (!result.ok) {
        input.messages.push(message('warn', 'ATM_TASKFLOW_ROSTER_SYNC_FOLLOWUP_FAILED', `${input.command} returned non-ok result; please rerun this follow-up command manually.`, { command: input.command, indexPath: input.indexPath, fromPath: input.fromPath }));
    }
    return { mode: 'follow-up-command', command: input.command, result };
}
function buildTasksImportCommand(input) { return `node atm.mjs tasks import --from ${quoteCliValue(input.fromPath)} --write --json`; }
function buildTaskflowOpenDryRunCommand(input) {
    const parts = ['node atm.mjs taskflow open --dry-run'];
    if (input.profilePath)
        parts.push(`--profile ${quoteCliValue(input.profilePath)}`);
    if (input.taskId)
        parts.push(`--task-id ${quoteCliValue(input.taskId)}`);
    if (input.outputPath)
        parts.push(`--output ${quoteCliValue(input.outputPath)}`);
    if (input.title)
        parts.push(`--title ${quoteCliValue(input.title)}`);
    parts.push('--json');
    return parts.join(' ');
}
function readPackageJsonForAutoEvidence(cwd) {
    const pkgPath = path.join(cwd, 'package.json');
    if (!existsSync(pkgPath))
        return null;
    try {
        const raw = readFileSync(pkgPath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
            return parsed;
        }
        return null;
    }
    catch {
        return null;
    }
}
function buildOrchestrationPlan(input) {
    const resolvedTaskId = input.hostPolicyDecision?.taskId ?? input.taskId ?? null;
    const resolvedOutputPath = input.hostPolicyDecision?.outputPath ?? input.outputPath ?? null;
    const followUpSteps = ['generate-via-tasks-new'];
    if (input.delegationContract.hostOpenerAvailable) {
        followUpSteps.unshift('resolve-delegation');
    }
    if (input.hostPolicyDecision?.sources.taskId === 'host-policy') {
        followUpSteps.push('allocate-task-id-via-host-policy');
    }
    if (input.hostPolicyDecision?.sources.outputPath === 'host-policy') {
        followUpSteps.push('resolve-output-path-via-host-policy');
    }
    if (input.openerMode === 'template-only-fallback') {
        followUpSteps.push('operator-supply-task-id-and-output');
    }
    if (resolvedOutputPath) {
        followUpSteps.push('import-into-runtime');
    }
    const rosterSyncPolicy = input.delegationContract.policy.rosterSyncPolicy;
    const rosterIndexPath = input.rosterIndexPath ?? input.delegationContract.policy.rosterSync.indexPath;
    let rosterFollowUpCommand = null;
    if (rosterSyncPolicy === 'follow-up-command' && rosterIndexPath && resolvedOutputPath) {
        rosterFollowUpCommand = buildRosterSyncCommand({ indexPath: rosterIndexPath, fromPath: resolvedOutputPath });
        followUpSteps.push('roster-sync-follow-up-command');
    }
    else if (rosterSyncPolicy === 'inline' && rosterIndexPath && resolvedOutputPath) {
        followUpSteps.push('roster-sync-inline');
    }
    return {
        generationSurface: 'tasks-new', wouldInvokeTasksNew: true, wouldInvokeTasksImport: Boolean(resolvedOutputPath), tasksNewCommand: buildTasksNewCommand({ taskId: resolvedTaskId, outputPath: resolvedOutputPath, template: input.template, title: input.title }), tasksImportCommand: resolvedOutputPath ? buildTasksImportCommand({
            fromPath: input.outputRoot ? resolveOutputAbsolute(input.outputRoot, resolvedOutputPath) : resolvedOutputPath
        }) : null, hostOpenerInvocation: input.delegationContract.displayHint, planningCard: resolvedOutputPath, targetRepository: input.profile?.ownerRepo ?? 'adopter-repo', nextDryRunCommand: buildTaskflowOpenDryRunCommand({ profilePath: input.profilePath, taskId: resolvedTaskId, outputPath: resolvedOutputPath,
            title: input.title }), nextImportCommand: resolvedOutputPath ? buildTasksImportCommand({ fromPath: input.outputRoot ? resolveOutputAbsolute(input.outputRoot, resolvedOutputPath) : resolvedOutputPath }) : null, rosterSyncPolicy, rosterIndexPath, rosterFollowUpCommand, followUpRequired: input.openerMode === 'template-only-fallback' || !resolvedTaskId || !resolvedOutputPath
            || (rosterSyncPolicy === 'follow-up-command' && Boolean(rosterFollowUpCommand)), followUpSteps, targetRepo: input.profile?.ownerRepo ?? 'adopter-repo', outputRepoRoot: input.outputRoot ?? null, profileRepoLabel: input.profile?.repoLabel ?? 'adopter-repo', policyDecision: { allocateTaskId: input.delegationContract.policy.allocateTaskId,
            resolveCanonicalOutputPath: input.delegationContract.policy.resolveCanonicalOutputPath, rosterSyncPolicy, rosterSyncIndexPath: rosterIndexPath, fallbackBehavior: input.delegationContract.policy.fallbackBehavior }, hostPolicyDecision: input.hostPolicyDecision ?? null
    };
}
function uniqueTaskIds(values) { return [...new Set(values.map((value) => value.trim()).filter(Boolean))]; }
function buildWriteReadinessHint(input) {
    if (input.openerMode === 'delegated-governed' && !input.writeRequested) {
        const hint = buildTaskflowOpenCommand(input.openArgv);
        const gaps = collectDelegatedOpenWriteGaps(input.openArgv, input.delegationContract.openerPath);
        const renderGap = hint.reason ? [`Cannot render POSIX sh command: ${hint.reason}. Supply safe literal arguments and rerun dry-run.`] : [];
        const missingPrerequisites = [...gaps, ...renderGap];
        return { schemaId: 'atm.taskflowOpenWriteReadinessHint.v1', status: hint.command && missingPrerequisites.length === 0 ? 'ready' : 'incomplete',
            summary: missingPrerequisites.length > 0 ? `taskflow open --write is not ready. Missing required flags: ${missingPrerequisites.join(', ')}.` : 'POSIX sh write hint preserves supplied open options; existing write prerequisites still apply.', missingPrerequisites, nextCommand: hint.command, nextCommandShell: hint.shell, operatorLane: 'taskflow open', fallbackSurface: null };
    }
    if (input.openerMode === 'delegated-governed') {
        return { schemaId: 'atm.taskflowOpenWriteReadinessHint.v1', status: 'ready',
            summary: 'taskflow open --write is ready to orchestrate the governed opener lane.', missingPrerequisites: [], nextCommand: 'node atm.mjs taskflow open --write --json', operatorLane: 'taskflow open', fallbackSurface: null };
    }
    const policy = input.delegationContract.policy;
    const missing = [];
    if (!input.profileLoaded) {
        missing.push('Load a planning/adopter profile via --profile <adopter-repo>/taskflow.profile.json');
    }
    else if (!input.delegationContract.invocable) {
        missing.push('Profile delegation must declare an invocable host opener (delegation.openerPath set and delegation.writerInvocation.describeOnly = false)');
    }
    const resolvedTaskId = input.hostPolicyDecision?.taskId ?? input.taskId;
    if (policy.allocateTaskId.mode !== 'host-opener' && !resolvedTaskId) {
        missing.push('Either set delegation.policy.allocateTaskId.mode = "host-opener" in the profile, or pass --task-id TASK-XXX-NNNN explicitly');
    }
    const resolvedOutputPath = input.hostPolicyDecision?.outputPath ?? input.outputPath;
    if (policy.resolveCanonicalOutputPath.mode !== 'host-opener' && !resolvedOutputPath) {
        missing.push('Either set delegation.policy.resolveCanonicalOutputPath.mode = "host-opener" in the profile, or pass --output <planning-relative-path> explicitly');
    }
    const status = input.openerMode === 'template-only-fallback' ? 'fallback' : 'incomplete';
    const summary = status === 'fallback'
        ? 'taskflow open --write will fail closed in template-only-fallback mode. Configure the listed prerequisites, or use tasks new as the explicit low-level generator surface.' : 'taskflow open --write prerequisites are incomplete. Resolve the listed items before retrying --write.';
    return { schemaId: 'atm.taskflowOpenWriteReadinessHint.v1', status, summary, missingPrerequisites: missing, nextCommand: null,
        operatorLane: 'taskflow open', fallbackSurface: 'tasks new (low-level generator)' };
}
function collectHistoricalDeliveryRefs(parsed) {
    const refs = [];
    const historicalDelivery = parsed.options.historicalDelivery;
    if (Array.isArray(historicalDelivery)) {
        refs.push(...historicalDelivery.map(String));
    }
    else if (typeof historicalDelivery === 'string' && historicalDelivery.trim()) {
        refs.push(historicalDelivery);
    }
    const deliveryCommit = parsed.options.deliveryCommit ? String(parsed.options.deliveryCommit) : null;
    if (deliveryCommit) {
        refs.push(deliveryCommit);
    }
    return [...new Set(refs)];
}
function collectHistoricalBatchRef(parsed) {
    const value = parsed.options.historicalBatch;
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}
function collectWaiverOutOfScopeDelivery(parsed) {
    const waiverOutOfScopeDelivery = parsed.options.waiverOutOfScopeDelivery === true || parsed.options.waiveOutOfScope === true;
    const reason = typeof parsed.options.reason === 'string' && parsed.options.reason.trim() ? parsed.options.reason.trim() : null;
    if (waiverOutOfScopeDelivery && !reason) {
        throw new CliError('ATM_TASKFLOW_CLOSE_WAIVER_REASON_REQUIRED', 'taskflow close --waiver-out-of-scope-delivery requires --reason <text>.', { exitCode: 2 });
    }
    return { waiverOutOfScopeDelivery, waiverReason: reason };
}
function resolveHistoricalBatchPath(cwd, batchRef) { const trimmed = batchRef.trim(); if (!trimmed)
    return null; if (path.isAbsolute(trimmed))
    return trimmed; if (trimmed.includes('/') || trimmed.includes('\\'))
    return path.resolve(cwd, trimmed); return path.join(cwd, '.atm', 'history', 'evidence', 'historical-batches', trimmed.endsWith('.json') ? trimmed : `${trimmed}.json`); }
function loadHistoricalBatchMatchedCommits(cwd, taskId, batchRef) {
    const batchPath = resolveHistoricalBatchPath(cwd, batchRef);
    if (!batchPath || !existsSync(batchPath)) {
        throw new CliError('ATM_TASKFLOW_CLOSE_HISTORICAL_BATCH_NOT_FOUND', `Historical batch evidence not found for ${batchRef}.`, { exitCode: 1,
            details: { taskId, batchRef, batchPath: batchPath ? relativePathFrom(cwd, batchPath) : null } });
    }
    const envelope = JSON.parse(readFileSync(batchPath, 'utf8'));
    const tasks = Array.isArray(envelope.tasks) ? envelope.tasks : [];
    const rawSlice = tasks.find((entry) => entry && typeof entry === 'object' && !Array.isArray(entry) && String(entry.taskId ?? '') === taskId);
    if (!rawSlice) {
        throw new CliError('ATM_TASKFLOW_CLOSE_HISTORICAL_BATCH_TASK_NOT_FOUND', `Historical batch ${batchRef} does not contain task ${taskId}.`, { exitCode: 1, details: { taskId, batchRef, batchPath: relativePathFrom(cwd, batchPath) } });
    }
    if (rawSlice.okToCloseTask !== true) {
        throw new CliError('ATM_TASKFLOW_CLOSE_HISTORICAL_BATCH_NOT_CLOSE_READY', `Historical batch ${batchRef} task slice for ${taskId} is not close-ready.`, { exitCode: 1, details: { taskId, batchRef, batchPath: relativePathFrom(cwd, batchPath), coverageStatus: rawSlice.coverageStatus ?? null, okToRecordEvidence: rawSlice.okToRecordEvidence === true,
                okToCloseTask: rawSlice.okToCloseTask === true, diagnosticOnly: rawSlice.diagnosticOnly === true, missingCoverage: Array.isArray(rawSlice.missingCoverage) ? rawSlice.missingCoverage : [] } });
    }
    return Array.isArray(rawSlice.matchedCommits) ? rawSlice.matchedCommits.filter((entry) => typeof entry === 'string' && entry.trim().length > 0) : [];
}
function resolveExistingHistoricalBatchStageFile(cwd, batchRef) { if (!batchRef)
    return null; const batchPath = resolveHistoricalBatchPath(cwd, batchRef); if (!batchPath || !existsSync(batchPath))
    return null; return normalizeRepoRelativePath(cwd, batchPath); }
function normalizeRepoRelativePath(repoRoot, filePath) {
    const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(repoRoot, filePath);
    return relativePathFrom(repoRoot, resolved).replace(/\\/g, '/');
}
function uniqueSorted(values) { return [...new Set(values.map((value) => value.replace(/\\/g, '/')).filter(Boolean))].sort((a, b) => a.localeCompare(b)); }
function readCurrentGitHead(cwd) { try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
}
catch {
    return null;
} }
const runnerSyncSurfaces = ['release/atm-onefile/atm.mjs', 'release/atm-root-drop', 'packages/cli/dist'];
const runnerGateBuildInputPatterns = ['packages/', 'scripts/', 'templates/', 'schemas/', 'atomic_workbench/', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.build.json'];
function isRunnerGateBuildInput(filePath) { const normalized = filePath.replace(/\\/g, '/').replace(/^\.\//, ''); return runnerGateBuildInputPatterns.some((pattern) => pattern.endsWith('/') ? normalized.startsWith(pattern) : normalized === pattern); }
function buildTaskflowRunnerGateDecision(filePaths) { const scopeClass = deriveAtmScopeClass(filePaths); const runnerGateIntersectingFiles = uniqueSorted(scopeClass.classifications.filter((entry) => entry.scopeClass.includes('code') && isRunnerGateBuildInput(entry.path)).map((entry) => entry.path)); const runnerGateDecision = scopeClass.hasCode ? 'required' : 'skipped-non-code'; return { schemaId: 'atm.taskflowRunnerGateDecision.v1', runnerGateDecision, runnerGateIntersectingFiles, sharedSurface: runnerGateDecision === 'required' ? 'runner-sync' : null, scopeClass }; }
function buildRunnerSyncEnqueueCommand(input) { const sealedSource = input.sealedSourceSha ?? '<sealed-source-sha>'; const surfaces = runnerSyncSurfaces.map((surface) => `--surface ${quoteCliValue(surface)}`).join(' '); return `node atm.mjs broker runner-sync enqueue --task ${input.taskId} --actor ${quoteCliValue(input.actorId || '<actor>')} --sealed-source-sha ${quoteCliValue(sealedSource)} ${surfaces} --json`; }
function buildRunnerSyncTaskflowCloseCommand(input) { return `node atm.mjs taskflow close --task ${input.taskId} --actor ${quoteCliValue(input.actorId || '<actor>')} --write --json`; }
function buildTaskflowStaleRunnerBlocker(input) { const sealedSourceSha = readCurrentGitHead(input.cwd); const enqueueCommand = buildRunnerSyncEnqueueCommand({ taskId: input.taskId, actorId: input.actorId, sealedSourceSha }); const buildCommand = 'ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build'; const closeCommand = buildRunnerSyncTaskflowCloseCommand({ taskId: input.taskId, actorId: input.actorId }); const admission = inspectRunnerSyncAdmission({ cwd: input.cwd, stewardActorId: input.actorId || '<actor>', sealedSourceSha, dirtyFiles: [] }); const ownership = admission.queueHeadOwnership; const actionChain = ownership.ok ? [buildCommand, closeCommand] : ownership.cleanupCommand ? [ownership.cleanupCommand, enqueueCommand] : ownership.queuePosition && ownership.queuePosition > 1 ? [`node atm.mjs broker runner-sync status --task ${input.taskId} --json`, buildCommand, closeCommand] : [enqueueCommand, buildCommand, closeCommand]; const queueStatus = ownership.queuePosition === null ? 'not enqueued' : `queued at position ${ownership.queuePosition}`; const requiredCommand = actionChain[0] ?? enqueueCommand; const summary = ownership.ok ? 'The frozen runner is stale and this task owns the active runner-sync queue head; run the runner-sync build, then retry taskflow close.' : ownership.cleanupCommand ? `The frozen runner is stale, but the runner-sync queue head is orphaned (${ownership.queueHeadHealth}); cleanup is required before enqueue/build/close.` : ownership.queuePosition && ownership.queuePosition > 1 ? `The frozen runner is stale and this task is ${queueStatus}; wait for the queue head before build. queueHeadHealth=${ownership.queueHeadHealth}.` : 'The frozen runner is stale and this task is not enqueued in runner-sync; enqueue before build so closeback can proceed without mutating the runner-sync queue silently.'; return { code: 'ATM_TASKFLOW_PRECLOSE_STALE_RUNNER', summary, requiredCommand, runnerSyncAdmission: admission, runnerSyncActionChain: actionChain, queuePosition: ownership.queuePosition, queueHeadHealth: ownership.queueHeadHealth, ...(input.runnerGateDecision ? { runnerGateDecision: input.runnerGateDecision.runnerGateDecision, runnerGateIntersectingFiles: input.runnerGateDecision.runnerGateIntersectingFiles, sharedSurface: input.runnerGateDecision.sharedSurface, scopeClass: input.runnerGateDecision.scopeClass } : {}) }; }
const runnerGateBuildInputTreePaths = RUNNER_INPUT_TREE_PATHS;
function readJsonRecordIfExists(filePath) { if (!existsSync(filePath))
    return null; try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
}
catch {
    return null;
} }
function gitCommandOk(cwd, args) { try {
    execFileSync('git', [...args], { cwd, stdio: ['ignore', 'ignore', 'ignore'] });
    return true;
}
catch {
    return false;
} }
function gitLines(cwd, args) { try {
    return execFileSync('git', [...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).split(/\r?\n/).map((entry) => entry.trim().replace(/\\/g, '/')).filter(Boolean);
}
catch {
    return [];
} }
function computeRunnerInputTreeHash(cwd, commitSha = 'HEAD') { try {
    const output = execFileSync('git', ['ls-tree', '-r', '-z', commitSha, '--', ...runnerGateBuildInputTreePaths], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    return `sha256:${createHash('sha256').update(filterRunnerInputTreeListing(output.toString('utf8'))).digest('hex')}`;
}
catch {
    return null;
} }
function normalizeReceiptStringArray(value) { return Array.isArray(value) ? uniqueSorted(value.filter((entry) => typeof entry === 'string').map((entry) => entry.trim())) : []; }
function objectRecord(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : null; }
function resolveTaskRunnerReceipt(cwd, taskId) {
    const directRef = `.atm/history/evidence/${taskId}.runner-sync-receipt.json`;
    const direct = readJsonRecordIfExists(path.join(cwd, directRef));
    if (direct)
        return { receiptRef: directRef, receipt: direct };
    const evidenceDir = path.join(cwd, '.atm', 'history', 'evidence');
    if (!existsSync(evidenceDir))
        return { receiptRef: directRef, receipt: null };
    const linked = readdirSync(evidenceDir).filter((entry) => entry.endsWith('.runner-sync-receipt.json')).flatMap((entry) => {
        const receiptRef = `.atm/history/evidence/${entry}`;
        const receipt = readJsonRecordIfExists(path.join(evidenceDir, entry));
        return receipt && normalizeReceiptStringArray(receipt.linkedTaskIds).includes(taskId) ? [{ receiptRef, receipt }] : [];
    });
    return linked.length === 1 ? linked[0] : { receiptRef: directRef, receipt: null };
}
function validateReceiptAttribution(receipt, runnerInputTreeHash) {
    const memberTaskIds = normalizeReceiptStringArray(receipt.memberTaskIds);
    if (memberTaskIds.length === 0)
        return 'receipt has no memberTaskIds';
    const childAttribution = objectRecord(receipt.childAttribution);
    const childReceipts = Array.isArray(receipt.childReceipts) ? receipt.childReceipts.map(objectRecord).filter((entry) => entry !== null) : [];
    const attributedByChildren = new Set(childReceipts.map((entry) => typeof entry.taskId === 'string' ? entry.taskId.trim() : '').filter(Boolean));
    const childrenCoverMembers = memberTaskIds.every((taskId) => attributedByChildren.has(taskId));
    if (childAttribution?.complete !== true && !childrenCoverMembers)
        return 'receipt child attribution is incomplete';
    const sealedSourceSha = typeof receipt.sealedSourceSha === 'string' ? receipt.sealedSourceSha : '';
    for (const child of childReceipts) {
        if (child.sealedSourceSha !== sealedSourceSha || child.sharedSealedInputDigest !== runnerInputTreeHash)
            return 'receipt child receipt is stale relative to sealed source or runner input hash';
    }
    return null;
}
function inspectRunnerReceiptPublicationClosure(input) {
    const resolvedReceipt = resolveTaskRunnerReceipt(input.cwd, input.taskId);
    const receiptRef = resolvedReceipt.receiptRef;
    const currentHead = readCurrentGitHead(input.cwd);
    const missing = (reason, extra) => ({ schemaId: 'atm.taskflowRunnerReceiptPublicationClosure.v1', status: 'missing', receiptRef, sealedSourceSha: null, currentHead, receiptRunnerInputTreeHash: null, currentRunnerInputTreeHash: null, publicationFiles: [], headDeltaPaths: [], runnerAffectingDeltaPaths: [], nonRunnerAffectingDeltaPaths: [], reason, ...extra });
    const rebuild = (reason, extra) => ({ schemaId: 'atm.taskflowRunnerReceiptPublicationClosure.v1', status: 'rebuild-required', receiptRef, sealedSourceSha: null, currentHead, receiptRunnerInputTreeHash: null, currentRunnerInputTreeHash: null, publicationFiles: [], headDeltaPaths: [], runnerAffectingDeltaPaths: [], nonRunnerAffectingDeltaPaths: [], reason, ...extra });
    const receipt = resolvedReceipt.receipt;
    if (!receipt)
        return missing('No durable runner-sync receipt exists for this task.');
    const publicationHandoff = resolveRunnerPublicationCloseHandoff({ taskId: input.taskId, receipt, cwd: input.cwd });
    if (!publicationHandoff.ok)
        return rebuild(publicationHandoff.reason ?? 'Runner publication handoff cannot be verified.');
    const sealedSourceSha = typeof receipt.sealedSourceSha === 'string' && receipt.sealedSourceSha.trim() ? receipt.sealedSourceSha.trim() : null;
    const receiptRunnerInputTreeHash = typeof receipt.runnerInputTreeHash === 'string' && receipt.runnerInputTreeHash.trim() ? receipt.runnerInputTreeHash.trim() : null;
    const graph = objectRecord(receipt.runnerInputGraph);
    const graphRunnerInputTreeHash = typeof graph?.aggregateInputTreeHash === 'string' ? graph.aggregateInputTreeHash : null;
    const lifecycle = objectRecord(receipt.lifecycle);
    if (!sealedSourceSha || !currentHead)
        return rebuild('Receipt or current HEAD is missing a usable source seal.', { sealedSourceSha, receiptRunnerInputTreeHash });
    if (lifecycle?.finalizable !== true)
        return rebuild('Receipt lifecycle is not finalizable.', { sealedSourceSha, receiptRunnerInputTreeHash });
    if (!receiptRunnerInputTreeHash || graphRunnerInputTreeHash !== receiptRunnerInputTreeHash)
        return rebuild('Receipt runnerInputTreeHash is missing or inconsistent with runnerInputGraph.', { sealedSourceSha, receiptRunnerInputTreeHash });
    const attributionProblem = validateReceiptAttribution(receipt, receiptRunnerInputTreeHash);
    if (attributionProblem)
        return rebuild(attributionProblem, { sealedSourceSha, receiptRunnerInputTreeHash });
    if (sealedSourceSha !== currentHead && !gitCommandOk(input.cwd, ['merge-base', '--is-ancestor', sealedSourceSha, currentHead]))
        return rebuild('Receipt sealedSourceSha is not current HEAD or an ancestor of current HEAD.', { sealedSourceSha, receiptRunnerInputTreeHash });
    const headDeltaPaths = sealedSourceSha === currentHead ? [] : gitLines(input.cwd, ['diff', '--name-only', `${sealedSourceSha}..${currentHead}`]);
    const classified = classifyRunnerAffectingPaths(headDeltaPaths);
    if (classified.runnerAffecting.length > 0)
        return rebuild('HEAD advanced through runner-affecting input paths; rebuild is required.', { sealedSourceSha, receiptRunnerInputTreeHash, headDeltaPaths, runnerAffectingDeltaPaths: classified.runnerAffecting, nonRunnerAffectingDeltaPaths: classified.nonRunnerAffecting });
    const currentRunnerInputTreeHash = computeRunnerInputTreeHash(input.cwd, 'HEAD');
    if (!currentRunnerInputTreeHash || currentRunnerInputTreeHash !== receiptRunnerInputTreeHash)
        return rebuild('Current runner input tree hash does not match the durable receipt.', { sealedSourceSha, receiptRunnerInputTreeHash, currentRunnerInputTreeHash, headDeltaPaths, runnerAffectingDeltaPaths: classified.runnerAffecting, nonRunnerAffectingDeltaPaths: classified.nonRunnerAffecting });
    return { schemaId: 'atm.taskflowRunnerReceiptPublicationClosure.v1', status: 'accepted', receiptRef, sealedSourceSha, currentHead, receiptRunnerInputTreeHash, currentRunnerInputTreeHash, publicationFiles: publicationHandoff.stageFiles, headDeltaPaths, runnerAffectingDeltaPaths: classified.runnerAffecting, nonRunnerAffectingDeltaPaths: classified.nonRunnerAffecting, reason: sealedSourceSha === currentHead ? 'Receipt is sealed to current HEAD and runner input hash matches.' : 'Receipt sealed source is a HEAD ancestor; only non-runner-affecting lifecycle/evidence delta occurred and runner input hash still matches.' };
}
function isTaskScopedLifecycleEvidencePath(taskId, filePath) { const normalized = filePath.replace(/\\/g, '/'); return normalized === `.atm/history/tasks/${taskId}.json` || normalized.startsWith(`.atm/history/task-events/${taskId}/`) || normalized.startsWith(`.atm/history/evidence/${taskId}.`); }
function isTaskScopedGeneratedDocumentationPath(filePath) { const normalized = filePath.replace(/\\/g, '/'); return normalized === 'docs/ERROR_CODES.md' || normalized === 'docs/governance/error-code-registry.json'; }
function isReceiptClosureDirtyFileAllowed(input) { if (input.closure.status !== 'accepted')
    return false; const normalized = input.filePath.replace(/\\/g, '/'); return input.closure.publicationFiles.includes(normalized) || normalized === input.closure.receiptRef || isTaskScopedLifecycleEvidencePath(input.taskId, normalized) || isTaskScopedGeneratedDocumentationPath(normalized); }
function applyRunnerReceiptPublicationClosureDirtyException(input) { const dirtyGuard = input.preflight.dirtyGuard; if (input.closure.status !== 'accepted' || dirtyGuard.blockingTrackedDirtyFiles.length === 0)
    return input.preflight; const allowedDirtyFiles = dirtyGuard.blockingTrackedDirtyFiles.filter((filePath) => isReceiptClosureDirtyFileAllowed({ taskId: input.taskId, filePath, closure: input.closure })); if (allowedDirtyFiles.length !== dirtyGuard.blockingTrackedDirtyFiles.length)
    return input.preflight; const allowed = new Set(allowedDirtyFiles); const adjustedDirtyGuard = { ...dirtyGuard, ok: true, reason: 'no-blocking-dirty-files', blockingTrackedDirtyFiles: [], scopeTrackedDirtyFiles: dirtyGuard.scopeTrackedDirtyFiles.filter((filePath) => !allowed.has(filePath)), governanceTrackedDirtyFiles: dirtyGuard.governanceTrackedDirtyFiles.filter((filePath) => !allowed.has(filePath)), advisoryTrackedDirtyFiles: uniqueSorted([...dirtyGuard.advisoryTrackedDirtyFiles, ...allowedDirtyFiles]) }; const keepBlocker = (entry) => entry.id !== 'scopeTrackedDirtyFiles' || adjustedDirtyGuard.scopeTrackedDirtyFiles.length > 0; const blockers = input.preflight.blockers.filter(keepBlocker); const operationalBlockers = input.preflight.operationalBlockers.filter(keepBlocker); return { ...input.preflight, ok: blockers.length === 0 && adjustedDirtyGuard.ok, blockers, operationalBlockers, scopeTrackedDirtyFiles: adjustedDirtyGuard.scopeTrackedDirtyFiles, dirtyGuard: adjustedDirtyGuard }; }
export function buildCloseOwnedDirtyPendingBlocker(input) { const blockingDirty = new Set(uniqueSorted(input.dirtyGuard.blockingTrackedDirtyFiles ?? [])); const closeOwnedFiles = uniqueSorted([...input.previewCommitBundle.targetRepo.stageFiles, ...input.previewCommitBundle.targetGovernanceFiles, ...input.previewCommitBundle.planningRepo.stageFiles, ...input.previewCommitBundle.planningFiles]); const pendingFiles = closeOwnedFiles.filter((file) => blockingDirty.has(file)); if (pendingFiles.length === 0)
    return null; const preview = pendingFiles.slice(0, 4).join(', '); const suffix = pendingFiles.length > 4 ? ` (+${pendingFiles.length - 4} more)` : ''; return { code: 'ATM_TASKFLOW_CLOSE_OWNED_DIRTY_PENDING', summary: `taskflow close owns blocking dirty file(s) (${preview}${suffix}); resolve the listed delivery residue before close --write.`, requiredCommand: `node atm.mjs taskflow pre-close --task ${input.taskId} --actor ${quoteCliValue(input.actorId || '<actor>')} --json`, files: pendingFiles, multiTaskCloseRecipe: 'Resolve or reconcile the listed blocking files through their governed delivery route, then rerun taskflow pre-close.' }; }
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
function tryGitScalar(cwd, args) {
    try {
        return execFileSync('git', [...args], { cwd, encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'] }).trim() || null;
    }
    catch {
        return null;
    }
}
function readGitRoot(startPath) { const probe = existsSync(startPath) && statSync(startPath).isDirectory() ? startPath : path.dirname(startPath); const root = tryGitScalar(probe, ['rev-parse', '--show-toplevel']); return root ? path.resolve(root) : null; }
function resolveProfileRepoRoot(profilePath, fallbackCwd) { if (!profilePath)
    return fallbackCwd; const resolvedProfilePath = path.resolve(profilePath); return readGitRoot(resolvedProfilePath) ?? path.dirname(resolvedProfilePath); }
function resolveTaskflowOpenOutputRoot(input) {
    if (!input.profile)
        return input.cwd;
    return resolveProfileRepoRoot(input.profilePath, input.cwd);
}
function csvOption(value) { return (Array.isArray(value) ? value : [value]).flatMap((item) => String(item ?? '').split(',')).map((entry) => entry.trim()).filter(Boolean); } /** The framework card template names the framework repository, so any other repository gets a repository-neutral card named after the profile's ownerRepo. ATM's built-in opener also requires the opening actor to declare the card's scope and validators because the card is the delivery contract. */
function builtinOpenerCardFields(input) { const options = input.parsed.options; const builtin = input.delegationContract.openerPath === BUILTIN_TASKFLOW_OPENER; if (!builtin && (options.template || isFrameworkRepository(input.cwd)))
    return { templateKey: input.template }; const scopePaths = csvOption(options.scopePath).map((entry) => entry.replace(/\\/g, '/').replace(/^\.\//, '')); const validators = csvOption(options.validator); const owner = String(options.actor ?? process.env.ATM_ACTOR_ID ?? '').trim(); /* Name only the flags actually missing: the old text always listed --scope-path and --validator, even when only --actor was absent. */ /* Name only the flags actually missing: the old text always listed --scope-path and --validator, even when only --actor was absent. */ const missingFlags = [...(!owner ? ['--actor'] : []), ...(scopePaths.length === 0 ? ['--scope-path'] : []), ...(validators.length === 0 ? ['--validator'] : [])]; if (builtin && missingFlags.length > 0) {
    throw new CliError('ATM_CLI_USAGE', `taskflow open --write with the built-in opener is missing ${missingFlags.join(', ')}. The task card is the delivery contract: --actor names its owner, --scope-path the files it may change, and --validator the commands that prove it.`, { exitCode: 2, details: { missingFlags: missingFlags.map((flag) => flag.split(' ')[0]), requiredFlags: ['--actor', '--scope-path', '--validator'], optionalFlags: ['--goal'] } });
} return { templateKey: options.template ? input.template : 'adopter-task', owner, repoName: input.ownerRepo ?? path.basename(input.openOutputRoot), scopePaths, validators, goal: options.goal ? String(options.goal) : undefined }; }
function resolveOutputAbsolute(root, outputPath) { return path.isAbsolute(outputPath) ? path.resolve(outputPath) : path.resolve(root, outputPath); }
function runGitOrThrow(cwd, args) {
    execFileSync('git', [...args], { cwd, encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'] });
}
async function executeFencedCloseCommit(input) {
    let bundle;
    try {
        bundle = await input.commit();
    }
    catch (error) {
        assertActiveCloseLease();
        return executeCloseWriteCommitPhase({ ...input, commit: async () => { throw error; } });
    }
    assertActiveCloseLease();
    return executeCloseWriteCommitPhase({ ...input, commit: async () => bundle });
}
async function runTaskflowClose(parsed, cwd, surface = 'close') {
    if (!parsed.options.write || !parsed.options.task || !parsed.options.actor || surface === 'pre-close')
        return runTaskflowClosePrepared(parsed, cwd, surface);
    return withCloseClaimRenewal({ cwd, taskId: String(parsed.options.task ?? ''), actorId: String(parsed.options.actor ?? '') }, () => runTaskflowClosePrepared(parsed, cwd, surface));
}
async function runTaskflowClosePrepared(parsed, cwd, surface = 'close') {
    const closeStartedAt = Date.now();
    const taskId = parsed.options.task ? String(parsed.options.task) : '';
    const actorId = parsed.options.actor ? String(parsed.options.actor) : '';
    const writeRequested = !!parsed.options.write;
    const noCommitRequested = !!parsed.options.noCommit;
    const autoEvidenceRequested = parsed.options.autoEvidence === true;
    const deferForeignState = parsed.options.deferForeignState === true;
    const deferForeignStaged = parsed.options.deferForeignStaged === true || deferForeignState;
    const deferGovernanceDirty = parsed.options.deferGovernanceDirty === true || deferForeignState;
    const commitMode = writeRequested ? noCommitRequested ? 'stage-only' : 'auto-commit' : 'dry-run';
    const profilePath = parsed.options.profile ? String(parsed.options.profile) : null;
    const historicalBatchRef = collectHistoricalBatchRef(parsed);
    const waiver = collectWaiverOutOfScopeDelivery(parsed);
    const explicitHistoricalDeliveryRefs = collectHistoricalDeliveryRefs(parsed);
    const historicalBatchMatchedCommits = historicalBatchRef ? loadHistoricalBatchMatchedCommits(cwd, taskId, historicalBatchRef) : [];
    const historicalDeliveryRefs = uniqueSorted([...explicitHistoricalDeliveryRefs, ...historicalBatchMatchedCommits]);
    if (!taskId) {
        throw new CliError('ATM_CLI_USAGE', `taskflow ${surface} requires --task <work-item-id>.`, { exitCode: 2 });
    }
    if (surface === 'pre-close' && !actorId) {
        throw new CliError('ATM_CLI_USAGE', 'taskflow pre-close requires --actor <id>.', { exitCode: 2 });
    }
    let profileData = null;
    if (profilePath) {
        profileData = loadProfile(profilePath);
    }
    const delegationContract = buildDelegationContract(profileData);
    const { taskDocument } = loadTaskDocumentOrThrow(cwd, taskId);
    const candidateAnchor = writeRequested ? readCloseCandidateAnchor(cwd, taskId) : null;
    const profileRepoRoot = profilePath && profileData
        ? resolveProfileRepoRoot(profilePath, cwd) : null;
    const closebackPathResolution = resolveClosebackPlanningPath({ cwd, taskId, taskDocument, profile: profileData, profileRepoRoot, delegationContract });
    if (profileData || writeRequested) {
        assertClosebackPlanningPathReady(closebackPathResolution, { profileSupplied: Boolean(profileData), requirePlanningPath: true });
    }
    const diagnosis = buildResidueDiagnosisEvidence(cwd, taskId, taskDocument);
    const enrichedDiagnosis = closebackPathResolution.planningMirrorPath ? { ...diagnosis, triangulation: { ...diagnosis.triangulation, planningFrontmatter: { status: closebackPathResolution.planningStatus ?? diagnosis.triangulation.planningFrontmatter.status, source: closebackPathResolution.planningMirrorPath } } } : diagnosis;
    const planningAuthorityDeliveryGate = inspectPlanningAuthorityDelivery({ cwd, taskDocument, historicalDeliveryRefs, resolvedPlanningMirrorPath: closebackPathResolution.planningMirrorPath });
    if (planningAuthorityDeliveryGate.required && historicalDeliveryRefs.length > 0 && !planningAuthorityDeliveryGate.ok) {
        throw new CliError('ATM_TASKFLOW_CLOSE_PLANNING_DELIVERY_INVALID', 'taskflow close could not verify the supplied planning-repo delivery commit against the task deliverables.', { exitCode: 1, details: { taskId, planningAuthorityDeliveryGate, historicalDeliveryRefs } });
    }
    const closebackPlan = buildClosebackPlan({ taskId, actorId: actorId || '<actor>', historicalDeliveryRefs, historicalBatchRef,
        waiverOutOfScopeDelivery: waiver.waiverOutOfScopeDelivery, waiverReason: waiver.waiverReason, planningAuthorityDeliveryGate, delegationContract, diagnosis: { bucket: enrichedDiagnosis.bucket, truth: enrichedDiagnosis.truth, residue: enrichedDiagnosis.residue, reason: enrichedDiagnosis.reason, nextCommand: enrichedDiagnosis.nextCommand, triangulation: enrichedDiagnosis.triangulation }, closebackPathResolution, cwd, taskDocument, targetFiles: [...resolveTaskflowDeclaredFiles(cwd, taskId, taskDocument)], planningFiles: closebackPathResolution.planningMirrorPath ? [closebackPathResolution.planningMirrorPath] : [] });
    const diagnostics = buildTaskflowCloseDiagnostics({ closeMode: closebackPlan.closeMode, writeRequested, actorSupplied: actorId.length > 0, taskIdSupplied: taskId.length > 0 });
    const previewCommitBundle = buildTaskflowCommitBundle({ cwd, taskId, actorId: actorId || null, commitMode, planningMirrorPath: closebackPlan.writerBoundary.planningMirrorPath,
        rosterIndexPath: closebackPlan.writerBoundary.rosterSyncPolicy === 'inline' ? closebackPlan.writerBoundary.rosterIndexPath : null, historicalDeliveryRefs, historicalBatchRef, planningAuthorityDeliveryOk: planningAuthorityDeliveryGate.ok });
    const hasUncommittedDeliverables = previewCommitBundle.targetDeliveryFiles.length > 0;
    const declaredFiles = [...resolveTaskflowDeclaredFiles(cwd, taskId, taskDocument)];
    const observedTaskEvidence = inspectObservedTaskEvidence(cwd, taskId);
    const rawHistoricalClosePreflight = buildTaskflowClosePreflight({ cwd, taskId, actorId: actorId || '<actor>', taskDocument, previewCommitBundle, historicalDeliveryRefs, deferForeignStaged, deferGovernanceDirty, waiverOutOfScopeDelivery: waiver.waiverOutOfScopeDelivery, waiverReason: waiver.waiverReason });
    let writeReadinessHint = buildTaskflowCloseWriteReadinessHint({ cwd, taskId, actorId, taskDocument, declaredFiles, closebackPlan, previewCommitBundle,
        historicalDeliveryRefs, deferForeignStaged, waiverOutOfScopeDelivery: waiver.waiverOutOfScopeDelivery, waiverReason: waiver.waiverReason, planningAuthorityDeliveryGate });
    const runnerGateFiles = uniqueSorted([...declaredFiles, ...previewCommitBundle.targetDeliveryFiles, ...previewCommitBundle.targetGovernanceFiles]);
    const runnerGateEvidence = buildTaskflowRunnerGateDecision(runnerGateFiles);
    const runnerReceiptPublicationClosure = inspectRunnerReceiptPublicationClosure({ cwd, taskId });
    const historicalClosePreflight = applyRunnerReceiptPublicationClosureDirtyException({ taskId, preflight: rawHistoricalClosePreflight, closure: runnerReceiptPublicationClosure });
    const runnerPublicationRequired = isRunnerSyncRequired(cwd) && runnerPublicationRequiredByPolicy(loadRunnerArtifactPolicy(cwd), runnerGateFiles, runnerGateEvidence.runnerGateDecision === 'required') && runnerReceiptPublicationClosure.status !== 'accepted';
    const nonRunnerBlockers = [...writeReadinessHint.blockers, ...preflightBlockersToWriteReadinessBlockers(historicalClosePreflight)];
    let closePublicationQueue = null;
    if (writeRequested && runnerPublicationRequired && nonRunnerBlockers.length === 0) {
        authorizeLaneCapability({ cwd, taskId, actorId, commandClass: 'taskflow-close-write' });
        const sealedSourceSha = readCurrentGitHead(cwd);
        if (!sealedSourceSha) {
            throw new CliError('ATM_TASKFLOW_CLOSE_PUBLICATION_SEAL_REQUIRED', 'taskflow close could not resolve the current HEAD for automatic runner publication registration.', { exitCode: 1 });
        }
        closePublicationQueue = enqueueTaskflowClosePublication({ cwd, taskId, actorId, sealedSourceSha });
    }
    const staleRunnerBlockers = runnerPublicationRequired ? [buildTaskflowStaleRunnerBlocker({ cwd, taskId, actorId, runnerGateDecision: runnerGateEvidence })] : [];
    const baseWriteBlockers = [...nonRunnerBlockers, ...staleRunnerBlockers];
    const closeOwnedDirtyPendingBlocker = baseWriteBlockers.length > 0 ? buildCloseOwnedDirtyPendingBlocker({ taskId, actorId: actorId || '<actor>', previewCommitBundle, dirtyGuard: historicalClosePreflight.dirtyGuard, fallbackCommand: baseWriteBlockers[0]?.requiredCommand ?? writeReadinessHint.nextCommand }) : null;
    if (baseWriteBlockers.length > 0 || closeOwnedDirtyPendingBlocker) {
        const mergedBlockers = prioritizeSharedHistoricalDeliveryBlockers([...baseWriteBlockers, ...(closeOwnedDirtyPendingBlocker ? [closeOwnedDirtyPendingBlocker] : [])], { taskId, actorId: actorId || '<actor>', historicalDeliveryRef: historicalDeliveryRefs[0] ?? null, outOfScopeFiles: historicalClosePreflight.mixedDeliveryCommit?.fileBuckets.outOfScopeSourceFiles ?? [], hasScopedHistoricalDelivery: (historicalClosePreflight.mixedDeliveryCommit?.deliverableFiles.length ?? 0) > 0, preserveDeliverableGate: writeRequested });
        writeReadinessHint = { ...writeReadinessHint, status: 'blocked', summary: mergedBlockers[0]?.summary ?? `taskflow close --write has ${mergedBlockers.length} known blocker(s) that dry-run can already disclose.`, blockers: mergedBlockers, nextCommand: mergedBlockers[0]?.requiredCommand ?? writeReadinessHint.nextCommand };
    }
    const packageJsonForAutoEvidencePlan = actorId ? readPackageJsonForAutoEvidence(cwd) : null;
    const autoEvidencePlan = actorId ? buildAutoEvidencePlan({ cwd, taskId, actorId, mode: writeRequested && autoEvidenceRequested ? 'execute' : 'dry-run', commandMapper: (declared) => mapAutoEvidenceCommand(declared, packageJsonForAutoEvidencePlan).command }) : null;
    const preCloseWriteBlocked = writeReadinessHint.status === 'blocked';
    const preCloseMessageLevel = historicalClosePreflight.ok && !preCloseWriteBlocked ? 'info' : 'warn';
    const preCloseMessageCode = !historicalClosePreflight.ok ? 'ATM_TASKFLOW_PRECLOSE_BLOCKED' : preCloseWriteBlocked ? 'ATM_TASKFLOW_PRECLOSE_WRITE_NOT_READY' : 'ATM_TASKFLOW_PRECLOSE_READY';
    const preCloseMessageText = !historicalClosePreflight.ok ? `taskflow pre-close found ${historicalClosePreflight.blockers.length} blocker(s) for ${taskId}; resolve them before taskflow close --write.` : preCloseWriteBlocked ? `taskflow pre-close found no preflight blockers for ${taskId}, but close --write is not ready; inspect writeReadinessHint.blockers before leaving this lane.` : `taskflow pre-close found no blockers for ${taskId}; inspect writeRollbackSummary before --write.`;
    if (surface === 'pre-close') {
        return { ...makeResult({ ok: historicalClosePreflight.ok && !preCloseWriteBlocked, command: 'taskflow pre-close', cwd, mode: 'pre-close', messages: [
                    message(preCloseMessageLevel, preCloseMessageCode, preCloseMessageText, { taskId, blockerCount: historicalClosePreflight.blockers.length, writeReadinessBlockerCount: writeReadinessHint.blockers.length, runnerGateDecision: runnerGateEvidence.runnerGateDecision })
                ], evidence: { historicalClosePreflight, writeReadinessHint, observedTaskEvidence, runnerGateDecision: runnerGateEvidence.runnerGateDecision, runnerGateIntersectingFiles: runnerGateEvidence.runnerGateIntersectingFiles, runnerGateScopeClass: runnerGateEvidence.scopeClass, runnerReceiptPublicationClosure, closebackPlan, governedCommitBundle: previewCommitBundle, residueDiagnosis: enrichedDiagnosis, closebackPathResolution,
                    ...(closePublicationQueue ? { closePublicationQueue } : {}), ...(autoEvidencePlan ? { autoEvidencePlan } : {}), ...(profileData ? { profile: profileData } : {}) } }), schemaId: 'atm.taskflowPreCloseResult.v1', writeEnabled: false, historicalClosePreflight };
    }
    const writeSupport = resolveCloseWriteSupport({ writeRequested, closeMode: closebackPlan.closeMode, actorSupplied: actorId.length > 0, taskIdSupplied: taskId.length > 0,
        historicalDeliveryGateRequired: closebackPlan.historicalDeliveryGate.required && !hasUncommittedDeliverables, historicalDeliverySupplied: historicalDeliveryRefs.length > 0 || historicalBatchRef !== null });
    if (surface === 'close' && writeRequested && closebackPlan.closeMode !== 'ambiguous-manual-review')
        assertTaskflowGitAuthor(cwd, actorId);
    if (writeRequested && !writeSupport.allowed) {
        throw new CliError(closebackPlan.closeMode === 'ambiguous-manual-review' ? 'ATM_TASKFLOW_CLOSE_AMBIGUOUS_RESIDUE' : 'ATM_TASKFLOW_CLOSE_WRITE_BLOCKED', writeSupport.reason, { exitCode: 1, details: { closeMode: closebackPlan.closeMode, writeSupport, diagnostics, closebackPlan, recommendedCommand: diagnosis.nextCommand } });
    }
    if (writeRequested && preCloseWriteBlocked) {
        const blocker = writeReadinessHint.blockers[0] ?? null;
        throw new CliError(blocker?.code ?? 'ATM_TASKFLOW_CLOSE_WRITE_BLOCKED', blocker?.summary ?? 'taskflow close --write has a known preflight blocker.', { exitCode: 1, details: { taskId, closeMode: closebackPlan.closeMode, writeReadinessHint, historicalClosePreflight, historicalDeliveries: historicalClosePreflight.mixedDeliveryCommit ? [historicalClosePreflight.mixedDeliveryCommit] : [], closePublicationQueue, recommendedCommand: blocker?.requiredCommand ?? writeReadinessHint.nextCommand } });
    }
    if (writeRequested && writeSupport.allowed) {
        authorizeLaneCapability({ cwd, taskId, actorId, commandClass: 'taskflow-close-write' });
    }
    if (writeRequested) {
        assertCommitBundleReady(previewCommitBundle);
    }
    if (writeRequested && writeSupport.allowed) {
        await beginCloseClaimRenewal();
        let autoEvidenceExecution = null;
        if (autoEvidenceRequested) {
            if (!actorId) {
                throw new CliError('ATM_CLI_USAGE', 'taskflow close --auto-evidence requires --actor <id>.', { exitCode: 2 });
            }
            const packageJson = readPackageJsonForAutoEvidence(cwd);
            autoEvidenceExecution = executeAutoEvidencePlan({ cwd, taskId, actorId, commandMapper: (declared) => mapAutoEvidenceCommand(declared, packageJson).command });
            if (!autoEvidenceExecution.ok) {
                throw new CliError('ATM_TASKFLOW_AUTO_EVIDENCE_FAILED', `Auto-evidence could not satisfy declared validators for ${taskId}.`, { exitCode: 1, details: { taskId, failedValidator: autoEvidenceExecution.failedValidator, remediationCommand: autoEvidenceExecution.remediationCommand, autoEvidenceExecution } });
            }
        }
        if (previewCommitBundle.targetDeliveryFiles.length > 0 && commitMode !== 'auto-commit') {
            throw new CliError('ATM_TASKFLOW_CLOSE_DELIVERY_COMMIT_REQUIRED', 'taskflow close --write --no-commit cannot close dirty source deliverables because backend close requires a delivery commit first. Rerun without --no-commit or commit through the governed taskflow close operator lane.', { exitCode: 1, details: { taskId, governedCommitBundle: previewCommitBundle,
                    remediation: `node atm.mjs taskflow close --task ${taskId} --actor ${actorId || '<actor>'} --write --json` } });
        }
        await pauseCloseClaimRenewal();
        const preparedCandidate = prepareCloseCandidate({ cwd, taskId, bundle: previewCommitBundle, scopeFiles: declaredFiles, anchor: candidateAnchor ?? undefined });
        return withCloseTransactionMutex({ repoRoot: cwd, taskId, actorId, assertAuthority: assertCloseClaimAuthority }, async () => {
            assertCloseCandidate(preparedCandidate);
            const taskLedgerPath = path.join(cwd, '.atm/history/tasks', `${taskId}.json`);
            const previousTaskContent = existsSync(taskLedgerPath) ? readFileSync(taskLedgerPath, 'utf8') : '';
            const planningCardSnapshot = capturePlanningCardSnapshot({ cwd,
                planningMirrorPath: closebackPlan.writerBoundary.planningMirrorPath });
            const expectedCloseWindowStageFiles = uniqueSorted([...previewCommitBundle.targetRepo.stageFiles, ...previewCommitBundle.targetDeliveryFiles, ...previewCommitBundle.targetGovernanceFiles]);
            let closeWindowLock = null;
            let closeWindowLockReleased = false;
            let deferredGovernanceDirty = deferGovernanceDirtyFiles(cwd, deferGovernanceDirty, taskId);
            let deferredGovernanceDirtyRestored = false;
            try {
                closeWindowLock = acquireCloseWindowStagedIndexLock({ cwd, taskId, actorId, expectedStageFiles: expectedCloseWindowStageFiles, deferForeignStaged, waitForHandoff: true });
                if (!closeWindowLock.ok) {
                    throw new CliError(closeWindowLock.blockedCode ?? 'ATM_CLOSE_WINDOW_STAGED_INDEX_BLOCKED', closeWindowLock.blockedSummary ?? 'Close window staged-index lock could not be acquired.', { exitCode: 1, details: { taskId, actorId, closeWindowLock, deferForeignStagedCommand: `node atm.mjs taskflow close --task ${taskId} --actor ${quoteCliValue(actorId)} --defer-foreign-staged --write --json` } });
                }
                assertCloseCandidate(preparedCandidate, { parkedPaths: closeWindowLock.lock?.foreignStagedEntries.map((entry) => entry.path), deferredFiles: deferredGovernanceDirty.files.map((entry) => entry.file) });
                const preCloseStagedFiles = readStagedFiles(cwd);
                const closeRecoveryLane = await import('./close-recovery.js');
                closeRecoveryLane.persistCloseRecoverySnapshot({ cwd, taskId, actorId, snapshot: { taskPath: taskLedgerPath, previousTaskContent, transitionPath: null, closurePacketPath: null, closeCommitWindowPath: null, closeWindowStagedIndexLockActive: closeWindowLock?.ok === true, planningCard: planningCardSnapshot, stagedArtifacts: [], preCloseStagedFiles } });
                const preCloseDeliveryCommit = await commitTaskflowDeliveryFiles({ bundle: previewCommitBundle, actorId, taskId, deferForeignStaged });
                assertActiveCloseLease();
                const effectiveHistoricalDeliveryRefs = preCloseDeliveryCommit?.commitSha ? uniqueSorted([...historicalDeliveryRefs, preCloseDeliveryCommit.commitSha]) : historicalDeliveryRefs;
                const backendArgv = buildCloseBackendArgv({ cwd, taskId,
                    actorId, backendSurface: closebackPlan.backendSurface, historicalDeliveryRefs: effectiveHistoricalDeliveryRefs, historicalBatchRef, historicalDeliveryRepo: closebackPlan.planningAuthorityDeliveryGate.ok ? closebackPlan.planningAuthorityDeliveryGate.repoRoot : null, waiverOutOfScopeDelivery: waiver.waiverOutOfScopeDelivery, waiverReason: waiver.waiverReason,
                    planningMirrorPath: closebackPlan.writerBoundary.planningMirrorPath, forceImport: diagnosis.bucket === 'stale-import' });
                if (closebackPlan.backendSurface === 'tasks-close') {
                    backendArgv.push(...buildTaskflowRunnerRecoveryArgs({ runnerPublicationAccepted: runnerReceiptPublicationClosure.status === 'accepted', emergencyApproval: parsed.options.emergencyApproval }));
                }
                const ledgerAlreadyClosedHistoricalCloseback = closebackPlan.backendSurface === 'tasks-close' && closebackPlan.closeMode === 'historical-delivery-close' && enrichedDiagnosis.triangulation.liveLedger.status === 'done' && effectiveHistoricalDeliveryRefs.length > 0;
                const backendResult = ledgerAlreadyClosedHistoricalCloseback ? makeResult({ ok: true, command: 'tasks close', cwd, mode: 'taskflow-closeback-reconcile', messages: [message('info', 'ATM_TASKFLOW_CLOSE_LEDGER_ALREADY_DONE', 'Live task ledger is already done; taskflow is reconciling planning closeback only.', { taskId, historicalDeliveryRefs: effectiveHistoricalDeliveryRefs })], evidence: {
                        action: 'closeback-reconcile', taskId, actorId, ledgerAlreadyDone: true, historicalDeliveryRefs: effectiveHistoricalDeliveryRefs
                    } }) : await withTaskflowOperatorLane(() => runTasks(backendArgv));
                assertActiveCloseLease();
                const rollbackSnapshot = buildCloseWriteRollbackSnapshot({ cwd, taskId, previousTaskContent, backendEvidence: backendResult.evidence, planningCard: planningCardSnapshot,
                    closeWindowStagedIndexLockActive: closeWindowLock?.ok === true, preCloseStagedFiles });
                const planningCardCloseback = closebackPlan.backendSurface === 'tasks-close' && backendResult.ok ? applyPlanningCardCloseback({ cwd, planningMirrorPath: closebackPlan.writerBoundary.planningMirrorPath, actorId, historicalDeliveryRefs: effectiveHistoricalDeliveryRefs }) : null;
                const rollbackSnapshotWithPlanning = planningCardCloseback?.transitionPath && rollbackSnapshot.planningCard ? { ...rollbackSnapshot, planningCard: { ...rollbackSnapshot.planningCard, transitionPath: planningCardCloseback.transitionPath }, stagedArtifacts: [...rollbackSnapshot.stagedArtifacts, planningCardCloseback.transitionPath] } : rollbackSnapshot;
                closeRecoveryLane.persistCloseRecoverySnapshot({ cwd, taskId, actorId, snapshot: rollbackSnapshotWithPlanning });
                let rosterCloseback = null;
                const closeMessages = [];
                const planningRosterPaths = closebackPlan.writerBoundary.rosterClosebackCommand && closebackPlan.writerBoundary.rosterIndexPath && closebackPlan.writerBoundary.planningMirrorPath ? resolvePlanningRosterPaths({ cwd, planningMirrorPath: closebackPlan.writerBoundary.planningMirrorPath, rosterIndexPath: closebackPlan.writerBoundary.rosterIndexPath }) : null;
                if (closebackPlan.writerBoundary.rosterClosebackCommand && closebackPlan.writerBoundary.rosterSyncPolicy === 'inline' && closebackPlan.writerBoundary.rosterIndexPath && closebackPlan.writerBoundary.planningMirrorPath) {
                    if (!planningRosterPaths?.repoRoot || !planningRosterPaths?.indexPath || !planningRosterPaths?.fromPath) {
                        throw new CliError('ATM_TASKFLOW_CLOSE_PLANNING_ROSTER_UNRESOLVED', planningRosterPaths?.reason ?? 'taskflow close could not resolve planning roster paths.', { exitCode: 1, details: { closebackPlan } });
                    }
                    rosterCloseback = { mode: 'inline', command: closebackPlan.writerBoundary.rosterClosebackCommand, result: await runTasksRosterUpdate(['--cwd', planningRosterPaths.repoRoot,
                            '--index', planningRosterPaths.indexPath, '--from', planningRosterPaths.fromPath]) };
                }
                else if (closebackPlan.writerBoundary.rosterClosebackCommand && closebackPlan.writerBoundary.rosterSyncPolicy === 'follow-up-command') {
                    if (!planningRosterPaths?.repoRoot || !planningRosterPaths.indexPath || !planningRosterPaths.fromPath) {
                        closeMessages.push(message('warn', 'ATM_TASKFLOW_CLOSE_ROSTER_SYNC_FOLLOWUP_UNRESOLVED', 'taskflow close --write could not resolve planning roster paths for the follow-up sync; please rerun the roster update command manually.', { command: closebackPlan.writerBoundary.rosterClosebackCommand }));
                        rosterCloseback = { mode: 'follow-up-command', command: closebackPlan.writerBoundary.rosterClosebackCommand };
                    }
                    else {
                        const command = buildRosterSyncCommand({ indexPath: planningRosterPaths.indexPath, fromPath: planningRosterPaths.fromPath });
                        rosterCloseback = await runRosterSyncFollowUp({ command, cwd: planningRosterPaths.repoRoot, indexPath: planningRosterPaths.indexPath, fromPath: planningRosterPaths.fromPath, messages: closeMessages });
                    }
                }
                const planningIndexAdvisory = buildTaskflowPlanningIndexAdvisory({ taskId,
                    planningRosterPaths, rosterCloseback, rosterCommand: closebackPlan.writerBoundary.rosterClosebackCommand ?? null });
                if (planningIndexAdvisory) {
                    closeMessages.push(message(planningIndexAdvisory.status === 'follow-up-required' ? 'warn' : 'info', planningIndexAdvisory.status === 'follow-up-required' ? 'ATM_TASKFLOW_CLOSE_PLANNING_INDEX_FOLLOWUP_REQUIRED' : 'ATM_TASKFLOW_CLOSE_PLANNING_INDEX_SYNCED', planningIndexAdvisory.status === 'follow-up-required' ? 'taskflow close succeeded; planning roster/index sync still needs an explicit follow-up command.' : 'taskflow close synced the planning roster/index and recorded the closeback fields.', planningIndexAdvisory));
                }
                assertActiveCloseLease();
                promoteTaskRuntimeHandoffs(cwd, taskId, 'completed');
                const commitBundleInput = buildTaskflowCommitBundle({ cwd, taskId, actorId, commitMode,
                    planningMirrorPath: closebackPlan.writerBoundary.planningMirrorPath, rosterIndexPath: closebackPlan.writerBoundary.rosterSyncPolicy === 'inline' ? closebackPlan.writerBoundary.rosterIndexPath : null, extraPlanningStageFiles: planningCardCloseback?.transitionPath ? [planningCardCloseback.transitionPath] : [], planningStageContent: planningCardCloseback?.stagedContent && planningCardCloseback.relativePath ? { [planningCardCloseback.relativePath]: planningCardCloseback.stagedContent } : undefined, backendResult: backendResult,
                    historicalDeliveryRefs: effectiveHistoricalDeliveryRefs, historicalBatchRef, planningAuthorityDeliveryOk: planningAuthorityDeliveryGate.ok });
                const { bundle: governedCommitBundle, transaction: closeWriteTransaction } = backendResult.ok ? await executeFencedCloseCommit({ cwd, taskId, actorId, snapshot: rollbackSnapshotWithPlanning, commit: () => finalizeTaskflowCommitBundle({ bundle: commitBundleInput, actorId,
                        taskId }) }) : { bundle: commitBundleInput, transaction: { schemaId: 'atm.closeWriteTransaction.v1', taskId, phase: 'pending', ok: false, failureStep: 'backend-close', failureCode: 'ATM_TASKFLOW_CLOSE_WRITE_FAILED', failureReason: 'backend close did not complete', rolledBackArtifacts: [], recoveryCommand: diagnosis.nextCommand, backendCloseApplied: false, commitBundleApplied: false } };
                const writeOk = backendResult.ok && closeWriteTransaction.ok && !governedCommitBundle.failClosed;
                const brokerRuntimeCleanup = writeOk ? clearBrokerRuntimeStateForTask({ cwd, taskId }).runtimeCleanup ?? null : null;
                const residueAdvisory = writeOk ? buildTaskflowCloseResidueAdvisory(enrichedDiagnosis) : null;
                if (residueAdvisory) {
                    closeMessages.push(message('warn', 'ATM_TASKFLOW_CLOSE_RESIDUE_ADVISORY', 'taskflow close succeeded; remaining planning mirror residue is advisory and should be reconciled separately.', residueAdvisory));
                }
                closeMessages.push(message(writeOk ? 'info' : 'error', writeOk ? 'ATM_TASKFLOW_CLOSE_WRITE_ORCHESTRATED' : closeWriteTransaction.phase === 'rolled_back' ? 'ATM_TASKFLOW_CLOSE_WRITE_ROLLED_BACK' : 'ATM_TASKFLOW_CLOSE_WRITE_FAILED', writeOk
                    ? `taskflow close orchestrated ${closebackPlan.backendSurface} for ${taskId}.` : closeWriteTransaction.phase === 'rolled_back' ? `taskflow close --write rolled back ${taskId} after a commit-bundle failure; ledger close state was restored.` : `taskflow close write failed for ${taskId}.`, { closeMode: closebackPlan.closeMode, backendSurface: closebackPlan.backendSurface }));
                const releasedCloseWindowLock = releaseCloseWindowStagedIndexLock({ cwd, taskId, actorId, outcome: writeOk ? 'committed' : closeWriteTransaction.phase === 'rolled_back' ? 'rolled_back' : 'aborted' });
                closeWindowLockReleased = true;
                deferredGovernanceDirty = restoreDeferredGovernanceDirtyFiles(cwd, deferredGovernanceDirty);
                deferredGovernanceDirtyRestored = true;
                closeRecoveryLane.recordCloseWriteOutcome({ cwd, taskId, outcome: writeOk ? 'completed' : closeWriteTransaction.phase === 'rolled_back' ? 'rolled-back' : 'failed', failure: writeOk ? null : closeWriteTransaction.failureReason ?? null });
                if (writeOk) {
                    assertActiveCloseLease();
                    clearCloseCandidate(preparedCandidate);
                }
                const closeTiming = { totalMs: Date.now() - closeStartedAt, lockedMs: Date.now() - Date.parse(closeWindowLock.lock?.acquiredAt ?? new Date().toISOString()) };
                return { ...makeResult({ ok: writeOk,
                        command: 'taskflow close', cwd, mode: 'write', messages: closeMessages, evidence: { closeTiming, preparedCandidate: { attemptId: preparedCandidate.attemptId, preparedAt: preparedCandidate.preparedAt }, closeMode: closebackPlan.closeMode, writeSupport, commitMode, runnerGateDecision: runnerGateEvidence.runnerGateDecision, runnerGateIntersectingFiles: runnerGateEvidence.runnerGateIntersectingFiles, runnerGateScopeClass: runnerGateEvidence.scopeClass, delegationContract, diagnostics, closebackPlan, backendResult, preCloseDeliveryCommit, planningCardCloseback, rosterCloseback, governedCommitBundle, closeWriteTransaction, closeWindowLock, releasedCloseWindowLock, brokerRuntimeCleanup, deferredGovernanceDirty,
                            residueDiagnosis: enrichedDiagnosis, residueAdvisory, planningIndexAdvisory, closebackPathResolution, ...(autoEvidenceExecution ? { autoEvidenceExecution, autoEvidencePlan: autoEvidenceExecution.plan } : {}), ...(profileData ? { profile: profileData } : {}) } }), schemaId: 'atm.taskflowCloseResult.v1', writeEnabled: true };
            }
            finally {
                if (activeCloseLeaseIsOwned() && closeWindowLock?.ok && !closeWindowLockReleased) {
                    releaseCloseWindowStagedIndexLock({ cwd, taskId, actorId, outcome: 'aborted' });
                }
                if (activeCloseLeaseIsOwned() && !deferredGovernanceDirtyRestored) {
                    restoreDeferredGovernanceDirtyFiles(cwd, deferredGovernanceDirty);
                }
            }
        });
    }
    return { ...makeResult({ ok: !writeReadinessHint.blockers.some((blocker) => blocker.code === 'ATM_TASKFLOW_CLOSE_COMMIT_BUNDLE_INCOMPLETE'), command: 'taskflow close', cwd, mode: 'dry-run', messages: [message(closebackPlan.closeMode === 'ambiguous-manual-review' || writeReadinessHint.status === 'blocked' ? 'warn' : 'info', closebackPlan.closeMode === 'ambiguous-manual-review' ? 'ATM_TASKFLOW_CLOSE_AMBIGUOUS_RESIDUE' : writeReadinessHint.status === 'blocked' ? 'ATM_TASKFLOW_CLOSE_WRITE_NOT_READY' : 'ATM_TASKFLOW_CLOSE_ORCHESTRATION_READY', closebackPlan.closeMode === 'ambiguous-manual-review' ? 'taskflow close dry-run blocked on ambiguous residue; operator review required.' : writeReadinessHint.status === 'blocked'
                    ? `taskflow close dry-run found known write blockers (${closebackPlan.closeMode}); inspect writeReadinessHint before --write.` : `taskflow close dry-run plan is ready (${closebackPlan.closeMode}).`, { taskId, closeMode: closebackPlan.closeMode })], evidence: { closeMode: closebackPlan.closeMode, commitMode, writeSupport, writeReadinessHint, delegationContract, diagnostics, closebackPlan,
                governedCommitBundle: previewCommitBundle, historicalClosePreflight, runnerGateDecision: runnerGateEvidence.runnerGateDecision, runnerGateIntersectingFiles: runnerGateEvidence.runnerGateIntersectingFiles, runnerGateScopeClass: runnerGateEvidence.scopeClass, runnerReceiptPublicationClosure, residueDiagnosis: enrichedDiagnosis, closebackPathResolution, ...(autoEvidencePlan ? { autoEvidencePlan } : {}), ...(profileData ? { profile: profileData } : {}) } }), schemaId: 'atm.taskflowCloseResult.v1', writeEnabled: false };
}
function promoteTaskRuntimeHandoffs(cwd, taskId, runOutcome) {
    const root = path.join(cwd, '.atm', 'runtime', 'handoff', taskId.replace(/[^A-Za-z0-9._-]/g, '_'));
    if (!existsSync(root))
        return;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory())
            continue;
        const runPath = teamHandoffRuntimeDirectory(cwd, taskId, entry.name);
        if (existsSync(path.join(runPath, 'manifest.json'))) {
            promoteTeamHandoffArchive({ cwd, taskId, teamRunId: entry.name, runOutcome });
        }
    }
}
export async function runTaskflow(argv = []) {
    const spec = getCommandSpec('taskflow');
    if (!spec) {
        throw new CliError('ATM_CLI_HELP_NOT_FOUND', 'No help spec found for taskflow.', { exitCode: 2 });
    }
    const parsed = parseArgsForCommand(spec, argv);
    const cwd = path.resolve(String(parsed.options.cwd ?? process.cwd()));
    const action = parsed.positional[0];
    let closeRecoveryPreview = null;
    if (action === 'close' && (parsed.options.status || parsed.options.wait)) {
        if (parsed.options.status && parsed.positional.length > 1)
            throw new CliError('ATM_CLI_USAGE', 'taskflow close does not support --status <value>; use tasks close --status for low-level status transitions. Query a close attempt with --status --attempt <id>.', { exitCode: 2 });
        if (parsed.options.write || parsed.options.detach || parsed.options.recover || parsed.options.abort)
            throw new CliError('ATM_CLI_USAGE', '--status/--wait cannot be combined with close writes.', { exitCode: 2 });
        return queryCloseAttempt({ cwd, taskId: String(parsed.options.task ?? ''), attemptId: String(parsed.options.attempt ?? ''), wait: parsed.options.wait === true, timeoutMs: parsed.options.timeoutMs === undefined ? undefined : Number(parsed.options.timeoutMs) });
    }
    if (action === 'close' && parsed.options.detach) {
        if (!parsed.options.write || parsed.options.noCommit || parsed.options.recover || parsed.options.abort || parsed.options.attempt)
            throw new CliError('ATM_CLI_USAGE', '--detach requires close --write with auto-commit and no recovery flags.', { exitCode: 2 });
        return startDetachedClose({ cwd, taskId: String(parsed.options.task ?? ''), actorId: String(parsed.options.actor ?? ''), argv });
    }
    if (action === 'close' && !parsed.options.recover && !parsed.options.abort && parsed.options.write) {
        const taskId = String(parsed.options.task ?? '');
        if (taskId) {
            const recovery = await import('./close-recovery.js');
            const inspection = recovery.inspectCloseRecovery({ cwd, taskId });
            if (inspection.state !== 'nothing-to-recover') {
                const verdict = await recovery.runTaskflowCloseRecovery(parseArgsForCommand(spec, ['close', '--task', taskId, '--actor', String(parsed.options.actor ?? ''), '--recover']), cwd);
                if (inspection.state === 'interrupted-landed')
                    closeRecoveryPreview = verdict;
                else
                    return { ...verdict, ok: false, messages: [...verdict.messages, message('error', 'ATM_CLOSE_RECOVERY_REQUIRED', 'An earlier close must be recovered or aborted before starting another close.', { inspection })] };
            }
        }
        if (process.env.ATM_CLOSE_ATTEMPT_TASK === taskId && process.env.ATM_CLOSE_ATTEMPT_ID)
            return runCloseAttemptWorker({ cwd, taskId, attemptId: process.env.ATM_CLOSE_ATTEMPT_ID, action: async () => { const result = await runTaskflowClose(parsed, cwd, 'close'); return { ...result, evidence: { ...result.evidence, closeRecoveryDryRun: closeRecoveryPreview } }; } });
    }
    if (action === 'status') {
        const taskId = parsed.options.task ? String(parsed.options.task) : '';
        if (!taskId)
            throw new CliError('ATM_CLI_USAGE', 'taskflow status requires --task <id>.', { exitCode: 2 });
        const status = readCloseTransactionStatus(cwd, taskId);
        return { ...makeResult({ ok: true, command: 'taskflow status', cwd, mode: 'read-only', messages: [message(status ? 'info' : 'warn', status ? 'ATM_TASKFLOW_CLOSE_STATUS_READ' : 'ATM_TASKFLOW_CLOSE_STATUS_MISSING', status ? `Close transaction status found for ${taskId}.` : `No close transaction status receipt found for ${taskId}.`, { taskId, status })], evidence: { taskId, closeTransactionStatus: status, closeRecovery: (await import('./close-recovery.js')).inspectCloseRecovery({ cwd, taskId }) } }), schemaId: 'atm.taskflowCloseStatusResult.v1', writeEnabled: false };
    }
    if (action === 'close' && (parsed.options.recover || parsed.options.abort)) {
        return (await import('./close-recovery.js')).runTaskflowCloseRecovery(parsed, cwd);
    }
    if (action === 'close') {
        const result = await runTaskflowClose(parsed, cwd, 'close');
        return { ...result, evidence: { ...result.evidence, closeRecoveryDryRun: closeRecoveryPreview } };
    }
    if (action === 'pre-close') {
        return runTaskflowClose(parsed, cwd, 'pre-close');
    }
    if (action === 'abandon') {
        return (await import('./abandon.js')).runTaskflowAbandon(parsed, cwd);
    }
    if (action !== 'open') {
        throw new CliError('ATM_CLI_USAGE', `Unknown taskflow action: ${action}. Supported actions: open, close, pre-close, abandon, status.`, { exitCode: 2 });
    }
    const writeRequested = !!parsed.options.write;
    const defaultProfilePath = path.join(cwd, 'taskflow.profile.json');
    const profilePath = parsed.options.profile ? String(parsed.options.profile) : existsSync(defaultProfilePath) ? defaultProfilePath : null;
    const taskId = parsed.options.taskId ? String(parsed.options.taskId) : null;
    const outputPath = parsed.options.output ? String(parsed.options.output) : null;
    const rosterIndexPath = parsed.options.rosterIndex ? String(parsed.options.rosterIndex) : null;
    const template = parsed.options.template ? String(parsed.options.template) : 'aao-l2-split';
    const title = parsed.options.title ? String(parsed.options.title) : 'New Task';
    let profileData = null;
    if (profilePath) {
        profileData = loadProfile(profilePath);
    }
    const openOutputRoot = resolveTaskflowOpenOutputRoot({ profilePath, profile: profileData, cwd });
    const prerequisiteInput = { profile: profileData, taskIdSupplied: taskId !== null, outputPathSupplied: outputPath !== null, writeRequested };
    const delegationContract = buildDelegationContract(profileData);
    const openerMode = resolveOpenerMode(prerequisiteInput);
    const writeSupport = resolveWriteSupport(prerequisiteInput);
    const diagnostics = buildTaskflowOpenDiagnostics(prerequisiteInput);
    let hostPolicyDecision = null;
    if (profileData && canResolveHostOpenerPolicy({ cwd: openOutputRoot, profile: profileData, delegationContract, taskId, outputPath, title })) {
        try {
            hostPolicyDecision = resolveHostOpenerPolicyDecision({ cwd: openOutputRoot, profile: profileData, delegationContract, taskId, outputPath, title });
            diagnostics.messages.push(...hostPolicyDecision.diagnostics);
        }
        catch (error) {
            if (writeRequested || taskId || outputPath) {
                throw error;
            }
        }
    }
    const orchestrationPlan = buildOrchestrationPlan({ profile: profileData, openerMode, delegationContract,
        outputRoot: openOutputRoot, taskId: hostPolicyDecision?.taskId ?? taskId, outputPath: hostPolicyDecision?.outputPath ?? outputPath, template, title, rosterIndexPath, hostPolicyDecision, profilePath });
    const writeReadinessHint = buildWriteReadinessHint({ openerMode, delegationContract, hostPolicyDecision, taskId, outputPath, profileLoaded: profileData != null, openArgv: argv, writeRequested });
    if (writeRequested) {
        const gitBase = describeMissingGitBase(openOutputRoot);
        if (!gitBase.hasHead) {
            throw new CliError('ATM_TASKFLOW_OPEN_GIT_BASE_MISSING', 'taskflow open --write needs a first commit: a card opened without one records no repository identity and cannot be claimed after git is set up.', { exitCode: 2, details: gitBase.details });
        }
    }
    if (writeRequested && !writeSupport.allowed) {
        // Framework maintenance has a temporary claim lane even without a host profile.
        // Offer authority acquisition only; opening a card must never silently claim work.
        let frameworkFallback = null;
        if (!profileData) {
            let frameworkRepository = false;
            try {
                frameworkRepository = JSON.parse(readFileSync(path.join(cwd, 'package.json'), 'utf8')).name === 'ai-atomic-framework';
            }
            catch { /* Not a framework checkout. */ }
            if (frameworkRepository) {
                const actor = String(parsed.options.actor ?? '<actor>');
                const files = csvOption(parsed.options.scopePath).join(',') || '<files>';
                frameworkFallback = `node atm.mjs framework-mode claim --actor ${quoteCliValue(actor)} --files ${quoteCliValue(files)} --reason ${quoteCliValue(title)} --json`;
            }
        }
        throw new CliError('ATM_TASKFLOW_TEMPLATE_ONLY_FALLBACK', frameworkFallback ? 'This framework checkout has no host opener profile. Use the governed framework-maintenance claim below, then edit, validate, commit, and release through that lane.' : openerMode === 'template-only-fallback' ? 'taskflow open --write is not available in template-only-fallback mode. Load an invocable host opener profile or use tasks new (low-level generator surface) for explicit template generation.'
            : 'taskflow open --write prerequisites are incomplete. Supply --task-id/--output or configure host-opener numbering and output-path policy.', { exitCode: 1, details: { openerMode, writeSupport, writeReadinessHint, delegationContract, diagnostics, orchestrationPlan, ...(frameworkFallback ? { fallbackChannel: 'framework-maintenance', requiredCommand: frameworkFallback } : {}), recommendedCommand: frameworkFallback ?? buildTasksNewCommand({ taskId: hostPolicyDecision?.taskId ?? taskId, outputPath: hostPolicyDecision?.outputPath ?? outputPath,
                    template, title }) } });
    }
    if (writeRequested && writeSupport.allowed) {
        const resolved = hostPolicyDecision ?? (profileData ? resolveHostOpenerPolicyDecision({ cwd: openOutputRoot, profile: profileData, delegationContract, taskId, outputPath, title }) : { taskId: taskId, outputPath: outputPath, sources: { taskId: 'explicit', outputPath: 'explicit' }, diagnostics: ['No host profile loaded; using the explicitly bounded task-id and output path.'], familyDrift: null });
        if (resolved.familyDrift) {
            throw new CliError('ATM_TASK_ID_FAMILY_DRIFT', resolved.familyDrift.message, { exitCode: 1, details: { familyDrift: resolved.familyDrift, planningCard: resolved.outputPath, targetRepository: profileData?.ownerRepo ?? 'adopter-repo', nextDryRunCommand: orchestrationPlan.nextDryRunCommand, nextImportCommand: orchestrationPlan.nextImportCommand } });
        }
        const targetAbsolute = resolveOutputAbsolute(openOutputRoot, resolved.outputPath);
        const hadExistingTarget = existsSync(targetAbsolute);
        let generated = null;
        if (!hadExistingTarget) {
            generated = await generateTaskCard({ cwd: openOutputRoot, taskId: resolved.taskId, title, outputPath: resolved.outputPath, ...builtinOpenerCardFields({ parsed, delegationContract, template, cwd, ownerRepo: profileData?.ownerRepo ?? null, openOutputRoot }) });
            mkdirSync(path.dirname(targetAbsolute), { recursive: true });
            writeFileSync(targetAbsolute, generated.content, 'utf8');
        }
        let runtimeImport = null;
        try {
            const runtimeImportResult = await withTaskflowOperatorLane(() => runTasks(['import', '--cwd', cwd, '--from', targetAbsolute, '--write']));
            runtimeImport = { command: buildTasksImportCommand({ fromPath: targetAbsolute }), result: runtimeImportResult };
        }
        catch (error) {
            if (!hadExistingTarget && existsSync(targetAbsolute)) {
                rmSync(targetAbsolute, { force: true });
            }
            throw error;
        }
        const openedTaskId = generated?.taskId ?? resolved.taskId; /* The opened card is the delivery contract: claim it next instead of opening it again. */
        const claimCommand = `node atm.mjs next --claim --actor ${quoteCliValue(parsed.options.actor ? String(parsed.options.actor) : '<id>')} --task ${openedTaskId} --json`;
        const effectiveRosterIndex = rosterIndexPath ?? delegationContract.policy.rosterSync.indexPath;
        let rosterSync = null;
        const writeMessages = [message('info', 'ATM_TASKFLOW_OPEN_WRITE_ORCHESTRATED', `taskflow open orchestrated tasks new generation at ${resolved.outputPath}.`, { openerMode, generationSurface: 'tasks-new', runtimeImported: true, requiredCommand: claimCommand })];
        if (delegationContract.policy.rosterSyncPolicy === 'inline' && effectiveRosterIndex) {
            const rosterResult = await runTasksRosterUpdate(['--cwd', cwd, '--index', effectiveRosterIndex, '--from', resolved.outputPath]);
            rosterSync = { mode: 'inline',
                command: buildRosterSyncCommand({ indexPath: effectiveRosterIndex, fromPath: resolved.outputPath }), result: rosterResult };
        }
        else if (delegationContract.policy.rosterSyncPolicy === 'follow-up-command' && effectiveRosterIndex) {
            const command = buildRosterSyncCommand({ indexPath: effectiveRosterIndex, fromPath: resolved.outputPath });
            rosterSync = await runRosterSyncFollowUp({ command, cwd,
                indexPath: effectiveRosterIndex, fromPath: resolved.outputPath, messages: writeMessages });
        }
        return { ...makeResult({ ok: true, command: 'taskflow open', cwd, mode: 'write', messages: writeMessages, evidence: { nextAction: { status: 'task-opened', command: claimCommand, reason: `opened ${openedTaskId}; claim it before editing its scope paths` }, openerMode, writeSupport, writeReadinessHint: { ...writeReadinessHint, nextCommand: claimCommand }, delegationContract, diagnostics, orchestrationPlan, hostPolicyDecision: resolved, generation: { surface: 'tasks-new',
                        taskId: generated?.taskId ?? resolved.taskId, sourcePath: generated?.sourcePath ?? resolved.outputPath, templateUsed: generated?.templateUsed ?? template, reusedExistingCard: hadExistingTarget, outputRepoRoot: openOutputRoot }, runtimeImport, rosterSync, ...(profileData ? { profile: profileData } : {}) } }), schemaId: 'atm.taskflowOpenResult.v1', writeEnabled: true, writeReadinessHint };
    }
    const result = makeResult({
        ok: true, command: 'taskflow open', cwd, mode: 'dry-run', messages: [message(hostPolicyDecision?.familyDrift ? 'warn' : openerMode === 'delegated-governed' ? 'info' : 'warn', hostPolicyDecision?.familyDrift ? 'ATM_TASK_ID_FAMILY_DRIFT' : openerMode === 'delegated-governed' ? 'ATM_TASKFLOW_OPEN_ORCHESTRATION_READY' : 'ATM_TASKFLOW_OPEN_TEMPLATE_ONLY_FALLBACK', hostPolicyDecision?.familyDrift
                ? hostPolicyDecision.familyDrift.message : openerMode === 'delegated-governed' ? 'taskflow open dry-run orchestration plan is ready for delegated governed entry.' : 'taskflow open is in template-only-fallback mode. --write will fail closed; see writeReadinessHint for the exact missing prerequisites. tasks new (low-level generator surface) remains the explicit non-governed escape hatch.', { cwd, openerMode, writeReadinessHintStatus: writeReadinessHint.status })], evidence: { openerMode, writeSupport, writeReadinessHint, delegationContract, diagnostics, orchestrationPlan, hostPolicyDecision, fallbackBehavior: delegationContract.policy.fallbackBehavior, ...(profileData ? { profile: profileData } : {}) }
    });
    return { ...result, schemaId: 'atm.taskflowOpenResult.v1', writeEnabled: false,
        writeReadinessHint };
}
export function buildTaskflowCloseResidueAdvisory(diagnosis) {
    const bucket = typeof diagnosis.bucket === 'string' ? diagnosis.bucket : null;
    const advisoryBuckets = new Set(['planning-mirror-only', 'stale-import', 'ledger-ahead-of-planning-mirror'
    ]);
    if (!bucket || !advisoryBuckets.has(bucket))
        return null;
    return { schemaId: 'atm.taskflowCloseResidueAdvisory.v1', bucket, truth: typeof diagnosis.truth === 'string' ? diagnosis.truth : null, residue: typeof diagnosis.residue === 'string' ? diagnosis.residue : null, reason: typeof diagnosis.reason === 'string' ? diagnosis.reason : null, recoveryCommand: typeof diagnosis.nextCommand === 'string'
            ? diagnosis.nextCommand : 'node atm.mjs tasks status --task <id> --residue --json', severity: 'warning', closeSucceeded: true };
}
export function buildTaskflowPlanningIndexAdvisory(input) {
    if (!input.rosterCommand && !input.planningRosterPaths?.indexPath)
        return null;
    const result = input.rosterCloseback?.result;
    const evidence = result && typeof result === 'object' && !Array.isArray(result) ? result.evidence : null;
    const evidenceRecord = evidence && typeof evidence === 'object' && !Array.isArray(evidence) ? evidence : {};
    const diff = evidenceRecord.diff && typeof evidenceRecord.diff === 'object' && !Array.isArray(evidenceRecord.diff) ? evidenceRecord.diff : null;
    const ok = result && typeof result === 'object' && !Array.isArray(result)
        ? result.ok === true : false;
    const unchanged = evidenceRecord.unchanged === true || (diff && typeof diff.before === 'string' && typeof diff.after === 'string' && diff.before === diff.after);
    return { schemaId: 'atm.taskflowPlanningIndexAdvisory.v1', taskId: input.taskId, status: ok ? (unchanged ? 'already-current' : 'updated') : 'follow-up-required',
        repoRoot: input.planningRosterPaths?.repoRoot ?? null, indexPath: input.planningRosterPaths?.indexPath ?? null, planningCardPath: input.planningRosterPaths?.fromPath ?? null, frontmatterFields: ['status', 'completed_by_agent', 'closedByActor', 'closedByCommand', 'lastTransitionId', 'delivery_commit'], requiredCommand: input.rosterCommand
            ?? (input.planningRosterPaths?.indexPath && input.planningRosterPaths?.fromPath ? buildRosterSyncCommand({ indexPath: input.planningRosterPaths.indexPath, fromPath: input.planningRosterPaths.fromPath }) : 'node atm.mjs tasks roster update --index <tasks/README.md> --from <task-card.md> --json'), diff: diff ? { before: diff.before ?? null, after: diff.after ?? null } : null };
}
