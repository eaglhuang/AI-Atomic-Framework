import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
const { existsSync, mkdirSync, readFileSync, readSync, writeFileSync } = fs;
function setStdinBlocking(blocking) {
    const setBlocking = fs.setBlocking;
    if (typeof setBlocking === 'function') {
        setBlocking(0, blocking);
    }
}
function hasNonBlockingStdinSupport() { return typeof fs.setBlocking === 'function'; }
function readStdinBytes(scratch) { return readSync(0, scratch, 0, scratch.length, null); }
import { ATM_ONLY_EXECUTION_ROUTE_NOTICE, describeRestrictedExecutionAdapterCapability, evaluateRestrictedExecution } from '../../_vendor/core/dist/team-agents/restricted-execution-gateway.js';
import { buildFrameworkTempClaimCommand, createFrameworkModeStatus, detectFrameworkRepoIdentity, isAtmCriticalNonDocSurface } from '../framework-development.js';
import { isPlanningMirrorPath, isTaskDirectionPathCandidate, readActiveTaskDirectionLocks } from '../task-direction.js';
import { extractPathLikeStringsFromPrompt, isPathAllowedByScope, isQuickfixPrompt, readActiveQuickfixLock } from '../work-channels.js';
import { hookContractVersion, hookMarker, hookProvider, inspectGitHooks, installGitHooks } from '../hook/git-hooks-installer.js';
import { evaluateTaskWorkAdmissionGate } from '../git-governance/work-admission-check.js';
import { classifyFastPathPreTool } from './pre-tool-fast-path.js';
import { agentClaimBindingDirectory, attributeHookIdentity, findSiblingAgentLockConflicts, announceAgentInvocation, findSiblingActors, mutatingCommandActors, readHookAgentIdentity, recordAgentClaimBinding } from './agent-lock-ownership.js';
import { evaluateTeamPreToolGate } from '../team-runtime-gates.js';
import { resolvePromptScopedTaskContext } from '../next/route-resolution/intent.js';
import { CliError, makeResult, message } from '../shared.js';
const adapterHookEvents = { copilot: ['sessionStart', 'userPromptSubmitted', 'preToolUse'], 'claude-code': ['UserPromptSubmit', 'PreToolUse', 'Stop'], cursor: [], gemini: [], codex: [], antigravity: [] };
/** Poll window for piped hook stdin when data may arrive shortly after process start. */
const HOOK_STDIN_POLL_MS = 50;
const HOOK_STDIN_CHUNK_BYTES = 64 * 1024;
/** Upper bound for the CLI entry to wait for EOF on piped hook stdin. */
const HOOK_STDIN_ASYNC_TIMEOUT_MS = 2000;
const hookStdinSleepBuffer = new Int32Array(new SharedArrayBuffer(4));
export function runIntegrationHookInvocation(argv, preloaded = {}) {
    const options = parseHookInvocationArgs(argv, preloaded);
    if (options.event === 'pre-agent') {
        return runPreAgentHook(options);
    }
    return runPreToolHook(options);
}
/** In-process validators inherit idle stdin pipes; opt out explicitly instead of reading. */
export function runIntegrationHookInvocationInProcess(argv) { return runIntegrationHookInvocation(['--no-stdin', ...argv]); }
export function installEditorIntegrationHooks(cwd, adapterId, options = {}) {
    const root = path.resolve(cwd);
    const repoIdentity = detectFrameworkRepoIdentity(root);
    const normalizedAdapterId = normalizeAdapterId(adapterId);
    if (normalizedAdapterId !== 'copilot' && normalizedAdapterId !== 'claude-code') {
        const report = { schemaId: 'atm.integrationHookInstallReport.v1', generatedAt: new Date().toISOString(), adapterId: normalizedAdapterId, supported: false, repoIdentity, writtenFiles: [], gitHooks: null, ok: repoIdentity.isFrameworkRepo ? false : true, reason: 'editor-hard-hooks-not-supported-by-adapter' };
        return report;
    }
    const hookFiles = normalizedAdapterId === 'copilot' ? createCopilotHookFiles() : createClaudeHookFiles(root);
    const writtenFiles = hookFiles.map((file) => file.path);
    if (options.dryRun !== true) {
        for (const file of hookFiles) {
            const absolutePath = path.join(root, file.path);
            mkdirSync(path.dirname(absolutePath), { recursive: true });
            writeFileSync(absolutePath, file.content, 'utf8');
        }
        patchIntegrationManifestWithHookContract(root, normalizedAdapterId, writtenFiles);
    }
    const gitHooks = repoIdentity.isFrameworkRepo && options.dryRun !== true ? installGitHooks(root, { frameworkRequired: true }) : inspectGitHooks(root, { frameworkRequired: repoIdentity.isFrameworkRepo });
    return { schemaId: 'atm.integrationHookInstallReport.v1', generatedAt: new Date().toISOString(), adapterId: normalizedAdapterId, supported: true, repoIdentity, writtenFiles, dryRun: options.dryRun === true,
        hookContractVersion, hookProvider, supportedHookEvents: adapterHookEvents[normalizedAdapterId], gitHooks, ok: options.dryRun === true ? true : verifyEditorIntegrationHooks(root, normalizedAdapterId).ok && gitHooks.ok };
}
export function verifyEditorIntegrationHooks(cwd, adapterId) {
    const root = path.resolve(cwd);
    const normalizedAdapterId = normalizeAdapterId(adapterId);
    const repoIdentity = detectFrameworkRepoIdentity(root);
    const supported = normalizedAdapterId === 'copilot' || normalizedAdapterId === 'claude-code';
    const hookFiles = supported ? normalizedAdapterId === 'copilot' ? ['.github/hooks/atm-framework-development.json'] : ['.claude/settings.json'] : [];
    const installedHookFiles = hookFiles.map((filePath) => inspectEditorHookFile(root, filePath, normalizedAdapterId));
    const manifest = readIntegrationManifestIfExists(root, normalizedAdapterId);
    const manifestHookContractOk = manifest ? manifest.hookContractVersion === hookContractVersion && manifest.hookProvider === hookProvider && Array.isArray(manifest.supportedHookEvents) && Array.isArray(manifest.installedHookFiles) : installedHookFiles.every((entry) => entry.present && entry.markerPresent);
    const gitHooks = inspectGitHooks(root, { frameworkRequired: repoIdentity.isFrameworkRepo });
    const editorHookFilesOk = supported && installedHookFiles.every((entry) => entry.present && entry.markerPresent);
    return { schemaId: 'atm.integrationHookVerifyReport.v1', generatedAt: new Date().toISOString(), adapterId: normalizedAdapterId, supported, repoIdentity, hookContractVersion, hookProvider, supportedHookEvents: adapterHookEvents[normalizedAdapterId] ?? [], installedHookFiles, manifestHookContractOk,
        gitHooks, ok: repoIdentity.isFrameworkRepo ? supported && editorHookFilesOk && manifestHookContractOk && gitHooks.ok : true };
}
export function inspectFrameworkHookReadiness(cwd) {
    const root = path.resolve(cwd);
    const repoIdentity = detectFrameworkRepoIdentity(root);
    const gitHooks = inspectGitHooks(root, { frameworkRequired: repoIdentity.isFrameworkRepo });
    const editorHooks = ['copilot', 'claude-code'].map((adapterId) => verifyEditorIntegrationHooks(root, adapterId));
    const anyEditorHookOk = editorHooks.some((entry) => entry.ok);
    return { schemaId: 'atm.frameworkHookReadiness.v1', generatedAt: new Date().toISOString(), repoIdentity, required: repoIdentity.isFrameworkRepo, gitHooks, editorHooks, ok: repoIdentity.isFrameworkRepo ? gitHooks.ok && anyEditorHookOk : true };
}
export function makeIntegrationHookInstallResult(cwd, adapterId, options = {}) {
    const report = installEditorIntegrationHooks(cwd, adapterId, options);
    return makeResult({ ok: report.ok, command: 'integration', cwd, messages: [report.ok ? message('info', 'ATM_INTEGRATION_HOOKS_INSTALLED', `Integration hooks installed for ${adapterId}.`, report) : message('error', 'ATM_INTEGRATION_HOOKS_INSTALL_FAILED', `Integration hooks could not be installed for ${adapterId}.`, report)], evidence: {
            action: 'hooks install', report
        }
    });
}
export function makeIntegrationHookVerifyResult(cwd, adapterId) {
    const report = verifyEditorIntegrationHooks(cwd, adapterId);
    return makeResult({ ok: report.ok, command: 'integration', cwd, messages: [report.ok ? message('info', 'ATM_INTEGRATION_HOOKS_VERIFY_OK', `Integration hooks verified for ${adapterId}.`, report) : message('error', 'ATM_INTEGRATION_HOOKS_VERIFY_FAILED', `Integration hooks are missing or drifted for ${adapterId}.`, report)], evidence: {
            action: 'hooks verify', report
        }
    });
}
function runPreAgentHook(options) {
    const status = createFrameworkModeStatus({ cwd: options.cwd, targetRepo: options.targetRepo });
    const promptText = options.prompt ?? stringifyPayload(options.stdinPayload);
    const promptSignals = extractPromptSignals(promptText);
    const taskIntentDetected = promptSignals.some((entry) => entry.startsWith('prompt:task'));
    const frameworkSignal = status.mode !== 'inactive' || ((status.repoIdentity.isFrameworkRepo || status.targetRepoIdentity?.isFrameworkRepo === true) && promptSignals.length > 0);
    const promptNextCommand = promptText.trim().length > 0 ? `node atm.mjs next --prompt ${quoteHookCliValue(promptText)} --json` : 'node atm.mjs next --prompt "<current user prompt>" --json';
    return makeResult({ ok: true, command: 'integration', cwd: options.cwd, messages: [taskIntentDetected
                ? message('info', 'ATM_TASK_INTENT_DETECTED', 'The prompt appears to reference ATM task cards; run prompt-scoped next before any task or source edits.', { editor: options.editor, requiredNextStep: promptNextCommand, promptSignals })
                : null, frameworkSignal ? message('warning', 'ATM_INTEGRATION_PRE_AGENT_FRAMEWORK_CONTEXT', 'ATM framework-development context is active or suspected; claim governed work before modifying critical framework files.', { editor: options.editor, mode: status.mode, promptSignals, requiredNextStep: promptNextCommand })
                : message('info', 'ATM_INTEGRATION_PRE_AGENT_NO_HARD_GATE', 'No ATM framework-development hard gate is required before the agent response.', { editor: options.editor, repoRole: status.repoRole })
        ].filter((entry) => entry !== null), evidence: { action: 'hook pre-agent', editor: options.editor, promptSignals, promptScopedNextCommand: promptNextCommand, frameworkStatus: status, instructions: frameworkSignal ? frameworkDevelopmentInstructions() : [] } });
}
function runPreToolHook(options) {
    const toolFiles = uniqueSorted([...options.files, ...extractFilesFromPayload(options.stdinPayload), ...extractFilesFromCommand(options.command ?? '')]);
    const toolCommand = options.command ?? extractCommandFromPayload(options.stdinPayload);
    const gitCommitIntent = /\bgit(?:\.exe)?\s+commit\b/i.test(toolCommand ?? '');
    const hookIdentity = attributeHookIdentity(options.cwd, readHookAgentIdentity(options.stdinPayload));
    if (isReadOnlyFastPathEligible(options.toolName, toolCommand)) {
        return makeResult({ ok: true, command: 'integration', cwd: options.cwd, messages: [message('info', 'ATM_INTEGRATION_PRE_TOOL_OK', 'ATM pre-tool hook passed (read-only tool).', { editor: options.editor, toolName: options.toolName, fastPath: 'read-only-tool' })], evidence: { action: 'hook pre-tool', editor: options.editor, toolName: options.toolName, toolFiles, fastPath: 'read-only-tool', hookIdentity } });
    }
    // A look-only shell command still passes the restricted-execution gateway before it skips repository inspection.
    if (options.command === toolCommand && classifyFastPathPreTool(options.stdinPayload) === 'look-only-command' && !evaluatePreToolExecution(toolCommand, options.editor, options.cwd)) {
        return makeResult({ ok: true, command: 'integration', cwd: options.cwd, messages: [message('info', 'ATM_INTEGRATION_PRE_TOOL_OK', 'ATM pre-tool hook passed (look-only command).', { editor: options.editor, toolName: options.toolName, fastPath: 'look-only-command' })], evidence: { action: 'hook pre-tool', editor: options.editor, toolName: options.toolName, toolFiles, fastPath: 'look-only-command', hookIdentity } });
    }
    // Only a commit's verdict depends on the repo-wide dirty set; every other check reads the tool's declared files.
    const status = createFrameworkModeStatus({ cwd: options.cwd, files: toolFiles, targetRepo: options.targetRepo, declaredFilesOnly: !gitCommitIntent, inferTargetRepo: gitCommitIntent || targetRepoCanChangeVerdict(toolFiles, options.cwd) });
    const frameworkRoot = status.targetRepoIdentity?.isFrameworkRepo && status.targetRepo ? status.targetRepo : status.repoIdentity.isFrameworkRepo ? options.cwd : null;
    const mutatingIntent = isMutatingToolIntent(options.toolName, toolCommand);
    const criticalFiles = frameworkRoot ? toolFiles.map((entry) => normalizePathForFrameworkRoot(entry, frameworkRoot)).filter(isAtmCriticalNonDocSurface) : [];
    const protectedStateFiles = mutatingIntent && !gitCommitIntent ? toolFiles.map((entry) => normalizePathForRepoRoot(entry, options.cwd)).filter(isProtectedAtmManagedStatePath) : [];
    const runtimeLockFiles = mutatingIntent && !gitCommitIntent ? toolFiles.map((entry) => normalizePathForRepoRoot(entry, options.cwd)).filter(isRuntimeLockStatePath) : [];
    const planningClosureFiles = status.mode === 'cross-repo-target-required' && isMutatingToolIntent(options.toolName, toolCommand) ? toolFiles.map((entry) => normalizePathForRepoRoot(entry, options.cwd)).filter(isPlanningClosureSurface) : [];
    const hasFrameworkTempClaim = status.activeLocks.some((entry) => /\/ATM-FRAMEWORK-TEMP-[^/]+\.lock\.json$/i.test(entry));
    const gitHooks = inspectGitHooks(frameworkRoot ?? options.cwd, { frameworkRequired: frameworkRoot !== null });
    const promptScopedContext = resolvePromptScopedTaskContext(options.cwd, { prompt: options.prompt });
    const promptScope = promptScopedContext.promptScope;
    const activeQuickfixLock = readActiveQuickfixLock(options.cwd);
    const quickfixAllowedPaths = activeQuickfixLock?.allowedFiles ?? [];
    const promptScopedHeadTasks = promptScope ? promptScope.status === 'queue' ? promptScope.selectedTasks.slice(0, 1) : promptScope.selectedTasks : [];
    const promptScopedAllowedPaths = promptScope ? buildPromptScopedAllowedPaths(promptScopedHeadTasks) : [];
    const promptScopedPlanningMirrorPaths = promptScope ? buildPromptScopedPlanningMirrorPaths(promptScopedHeadTasks) : [];
    const promptScopedAllowsPlanningMirror = promptScopedHeadTasks.some((task) => task.allowPlanningMirror === true);
    const activeDirectionLocks = readActiveTaskDirectionLocks(options.cwd);
    const commandActors = mutatingCommandActors(toolCommand);
    const siblingActors = findSiblingActors(options.cwd, hookIdentity, commandActors, activeDirectionLocks);
    if (siblingActors.length > 0) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_TOOL_SCOPE_DRIFT_BLOCKED', 'This command acts as an actor that another subagent in this conversation claimed.', { editor: options.editor, siblingActors, agentId: hookIdentity.agentId, nextStep: 'Use your own --actor, or hand the change back to the main conversation.' })], evidence: { action: 'hook pre-tool', editor: options.editor, toolName: options.toolName, toolFiles, siblingActors, hookIdentity, enforceHostBlock: true } });
    }
    recordAgentClaimBinding(options.cwd, hookIdentity, toolCommand, activeDirectionLocks);
    announceAgentInvocation(options.cwd, hookIdentity, commandActors);
    const activeWorkAdmission = mutatingIntent && !gitCommitIntent && activeDirectionLocks.length === 1 && toolFiles.length > 0
        ? evaluateTaskWorkAdmissionGate({
            cwd: options.cwd,
            taskId: activeDirectionLocks[0].taskId,
            operation: 'write',
            files: toolFiles.map((entry) => normalizePathForRepoRoot(entry, options.cwd)),
            producingAtmCommand: 'node atm.mjs integration hook pre-tool --json'
        })
        : null;
    const directionLockAllowedPaths = uniqueSorted(activeDirectionLocks.flatMap((lock) => lock.allowedFiles));
    const directionLockPlanningMirrorPaths = uniqueSorted(activeDirectionLocks.flatMap((lock) => lock.planningMirrorPaths ?? []));
    const directionLockAllowsPlanningMirror = activeDirectionLocks.some((lock) => lock.allowPlanningMirror === true);
    const directionLockDriftFiles = mutatingIntent && !gitCommitIntent && activeDirectionLocks.length > 0 && directionLockAllowedPaths.length > 0 ? toolFiles.map((entry) => normalizePathForRepoRoot(entry, options.cwd)).filter((entry) => !isPromptScopeDriftExempt(entry)).filter((entry) => !isToolFileInPromptScope(entry, directionLockAllowedPaths)) : [];
    const directionLockPlanningMirrorDriftFiles = mutatingIntent && !gitCommitIntent && activeDirectionLocks.length > 0 && directionLockPlanningMirrorPaths.length > 0 && !directionLockAllowsPlanningMirror ? toolFiles.map((entry) => normalizePathForRepoRoot(entry, options.cwd)).filter((entry) => !isPromptScopeDriftExempt(entry)).filter((entry) => isPlanningMirrorPath(entry, directionLockPlanningMirrorPaths)) : [];
    const promptScopedClaimRequired = mutatingIntent && !gitCommitIntent && !activeQuickfixLock && activeDirectionLocks.length === 0 && Boolean(promptScopedContext.taskIntent?.taskScopeMentioned) && (promptScope?.status === 'ready' || promptScope?.status === 'queue');
    const promptScopedQuickfixRequired = mutatingIntent && !gitCommitIntent && !activeQuickfixLock && activeDirectionLocks.length === 0 && Boolean(options.prompt) && !Boolean(promptScopedContext.taskIntent?.taskScopeMentioned) && isQuickfixPrompt(options.prompt ?? '') && extractPathLikeStringsFromPrompt(options.prompt ?? '').length > 0;
    const promptScopeDriftFiles = mutatingIntent && !gitCommitIntent && activeDirectionLocks.length === 0 && Boolean(promptScopedContext.taskIntent?.taskScopeMentioned) && (promptScope?.status === 'ready' || promptScope?.status === 'queue') && promptScopedAllowedPaths.length > 0 ? toolFiles.map((entry) => normalizePathForRepoRoot(entry, options.cwd)).filter((entry) => !isPromptScopeDriftExempt(entry))
        .filter((entry) => !isToolFileInPromptScope(entry, promptScopedAllowedPaths)) : [];
    const promptScopedPlanningMirrorDriftFiles = mutatingIntent && !gitCommitIntent && activeDirectionLocks.length === 0 && Boolean(promptScopedContext.taskIntent?.taskScopeMentioned) && (promptScope?.status === 'ready' || promptScope?.status === 'queue') && promptScopedPlanningMirrorPaths.length > 0 && !promptScopedAllowsPlanningMirror ? toolFiles.map((entry) => normalizePathForRepoRoot(entry, options.cwd))
        .filter((entry) => !isPromptScopeDriftExempt(entry)).filter((entry) => isPlanningMirrorPath(entry, promptScopedPlanningMirrorPaths)) : [];
    const quickfixDriftFiles = mutatingIntent && !gitCommitIntent && Boolean(activeQuickfixLock) && quickfixAllowedPaths.length > 0 ? toolFiles.map((entry) => normalizePathForRepoRoot(entry, options.cwd)).filter((entry) => !isPromptScopeDriftExempt(entry)).filter((entry) => !isPathAllowedByScope(entry, quickfixAllowedPaths)) : [];
    const staticEvidenceArtifactFiles = mutatingIntent && !gitCommitIntent ? toolFiles.map((entry) => normalizePathForRepoRoot(entry, options.cwd)).filter(isStaticEvidenceArtifactPath) : [];
    const restrictedExecution = evaluatePreToolExecution(toolCommand, options.editor, options.cwd);
    const rawGitMutation = restrictedExecution ? toRawGitMutationFinding(restrictedExecution) : null;
    const rawGitProtectedLedgerFiles = rawGitMutation && rawGitMutation.riskLevel === 'destructive'
        ? toolFiles.map((entry) => normalizePathForRepoRoot(entry, options.cwd)).filter(isProtectedAtmLedgerStatePath)
        : [];
    if (rawGitMutation && rawGitProtectedLedgerFiles.length > 0) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_PROTECTED_LEDGER_RAW_GIT_MUTATION_BLOCKED', 'Raw destructive Git cleanup against ATM task/evidence ledger state is blocked. Use a governed ATM recovery or lifecycle command for the exact task instead.', { editor: options.editor, command: toolCommand,
                    gitAction: rawGitMutation.action, riskLevel: rawGitMutation.riskLevel, protectedLedgerFiles: rawGitProtectedLedgerFiles, requiredCommand: 'node atm.mjs tasks verify|reconcile|repair-closure --task <task-id> --actor <actor-id> --json, or request an explicit governed destructive-override lease for the exact task scope' })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, toolCommand, rawGitMutation: { ...rawGitMutation, protectedLedgerFiles: rawGitProtectedLedgerFiles, ledgerProtection: 'fail-closed' }, frameworkStatus: status, relatedBacklog: 'ATM-BUG-2026-07-19-045' }
        });
    }
    if (rawGitMutation) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_RAW_GIT_MUTATION_BLOCKED', 'Raw Git mutation is blocked for AI agents in supported integrations. Use ATM-governed Git tools or a scoped Broker lease instead.', { editor: options.editor, command: toolCommand,
                    gitAction: rawGitMutation.action, riskLevel: rawGitMutation.riskLevel, requiredCommand: rawGitMutation.requiredCommand, overridePolicy: rawGitMutation.overridePolicy })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, toolCommand, rawGitMutation, restrictedExecutionReceipt: rawGitMutation.receipt, frameworkStatus: status, relatedBacklog: 'ATM-BUG-2026-07-12-161', relatedTask: 'TASK-AAO-0189' }
        });
    }
    if (restrictedExecution) {
        const restrictedExecutionFinding = toRestrictedExecutionFinding(restrictedExecution);
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_RESTRICTED_EXECUTION_BLOCKED', 'Direct interpreter evaluation or shell mutation is not an approved worker route. Use the ATM command returned by the current playbook or diagnostic.', { editor: options.editor, command: toolCommand,
                    reasonCode: restrictedExecutionFinding.reasonCode, executableClass: restrictedExecutionFinding.executableClass, requiredCommand: restrictedExecutionFinding.requiredCommand, atmOnlyRouteNotice: restrictedExecutionFinding.atmOnlyRouteNotice, overridePolicy: restrictedExecutionFinding.overridePolicy })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, toolCommand,
                restrictedExecution: restrictedExecutionFinding, restrictedExecutionReceipt: restrictedExecutionFinding.receipt, frameworkStatus: status }
        });
    }
    if (status.mode === 'cross-repo-target-required' && gitCommitIntent) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_INTEGRATION_PRE_TOOL_TARGET_REPO_COMMIT_BLOCKED', 'Git commit is blocked in the planning repository while ATM framework closure authority belongs to the target repository.', { editor: options.editor, targetRepo: status.targetRepo,
                    nextStep: status.targetRepo ? `cd "${status.targetRepo}" ; node atm.mjs next --claim --actor <id> --json` : 'node atm.mjs next --json' })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, gitCommitIntent, frameworkStatus: status }
        });
    }
    if (gitCommitIntent && status.repoIdentity.isFrameworkRepo && !gitHooks.ok) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_INTEGRATION_PRE_TOOL_GIT_HOOK_MISSING', 'Git commit is blocked because ATM framework Git hooks are missing or drifted.', { editor: options.editor, installCommand: 'node atm.mjs integration hooks install <editor-id> --json' })],
            evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, gitCommitIntent, gitHooks, frameworkStatus: status }
        });
    }
    if (planningClosureFiles.length > 0) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_INTEGRATION_PRE_TOOL_TARGET_REPO_CLOSURE_REQUIRED', 'Planning repository task/evidence edits are blocked because ATM framework closure authority belongs to the target repository.', { editor: options.editor, blockedFiles: planningClosureFiles, targetRepo: status.targetRepo,
                    nextStep: status.targetRepo ? `cd "${status.targetRepo}" ; node atm.mjs next --claim --actor <id> --json` : 'node atm.mjs next --json' })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, blockedFiles: planningClosureFiles, frameworkStatus: status }
        });
    }
    if (runtimeLockFiles.length > 0 && !isAuthorizedRuntimeLockMutationCommand(toolCommand)) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_RUNTIME_LOCK_MANUAL_EDIT_BLOCKED', 'Manual edits to .atm/runtime/locks/** are blocked. Runtime locks must be changed only by ATM CLI lifecycle commands.', { editor: options.editor, blockedFiles: runtimeLockFiles,
                    requiredCommand: 'node atm.mjs next --claim --actor <id> --prompt "<current user prompt>" --json', nextStep: 'If a lock is stale, use node atm.mjs tasks lock cleanup ... or node atm.mjs lock release ... instead of editing lock JSON.' })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, blockedFiles: runtimeLockFiles, toolCommand, frameworkStatus: status }
        });
    }
    if (protectedStateFiles.length > 0 && !isAuthorizedAtmStateMutationCommand(toolCommand)) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_PROTECTED_STATE_MANUAL_EDIT_BLOCKED', 'ATM protected runtime/task/evidence state must be mutated through ATM CLI commands, not by direct file edits.', { editor: options.editor, blockedFiles: protectedStateFiles,
                    nextStep: 'Use node atm.mjs next/tasks/evidence/framework-mode commands instead of editing .atm history or runtime state files directly.' })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, blockedFiles: protectedStateFiles, toolCommand, frameworkStatus: status }
        });
    }
    if (staticEvidenceArtifactFiles.length > 0 && !isAuthorizedStaticEvidenceArtifactCommand(toolCommand)) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_STATIC_EVIDENCE_IMPERSONATION_BLOCKED', 'Do not hand-edit static evidence artifacts. Generate reports with ATM commands and record closure evidence through atm evidence/tasks commands.', {
                    editor: options.editor, blockedFiles: staticEvidenceArtifactFiles, nextStep: 'Use node atm.mjs evidence add ... for closure proof, and generate report artifacts through atm/validator commands instead of direct file edits.'
                })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, blockedFiles: staticEvidenceArtifactFiles, toolCommand, frameworkStatus: status }
        });
    }
    const baseSyncInvocation = options.files.length === 0 && extractFilesFromPayload(options.stdinPayload).length === 0 && criticalFiles.every(file => file === 'atm.mjs') && isFrameworkBaseSyncInvocation(toolCommand);
    if (criticalFiles.length > 0 && !hasFrameworkTempClaim && activeDirectionLocks.length === 0 && !baseSyncInvocation) {
        const claimCommand = buildFrameworkTempClaimCommand(criticalFiles, 'temporary framework maintenance before tool edit');
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_INTEGRATION_PRE_TOOL_FRAMEWORK_CLAIM_REQUIRED', 'Framework critical source edit is blocked until ATM framework work is claimed.', { editor: options.editor, criticalFiles, nextStep: claimCommand
                })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, criticalFiles, frameworkClaimCommand: claimCommand, frameworkStatus: status }
        });
    }
    if (quickfixDriftFiles.length > 0) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_QUICKFIX_SCOPE_EXCEEDED', 'Tool edit scope drifted away from the active ATM quickfix lock.', { editor: options.editor, blockedFiles: quickfixDriftFiles, scopePaths: quickfixAllowedPaths.slice(0, 40),
                    nextStep: 'Finish or release the active quickfix lock before editing unrelated files.' })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, quickfixDriftFiles, quickfixLock: activeQuickfixLock, frameworkStatus: status }
        });
    }
    if (directionLockPlanningMirrorDriftFiles.length > 0) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_PLANNING_MIRROR_BLOCKED', 'Target-repo edits are trying to create or mutate a planning mirror path. Planning files stay read-only unless the task explicitly allows mirror/import work.', { editor: options.editor,
                    blockedFiles: directionLockPlanningMirrorDriftFiles, planningReadOnlyPaths: uniqueSorted(activeDirectionLocks.flatMap((lock) => lock.planningReadOnlyPaths ?? [])).slice(0, 20), planningMirrorPaths: directionLockPlanningMirrorPaths.slice(0, 20), nextStep: 'Work only inside targetWork.allowedFiles, or add explicit allow_planning_mirror metadata for mirror/import tasks.' })], evidence: { action: 'hook pre-tool',
                editor: options.editor, toolName: options.toolName, toolFiles, directionLockPlanningMirrorDriftFiles, activeDirectionLocks, frameworkStatus: status }
        });
    }
    const siblingConflict = mutatingIntent && !gitCommitIntent ? findSiblingAgentLockConflicts({ cwd: options.cwd, identity: hookIdentity, locks: activeDirectionLocks, covers: isToolFileInPromptScope, files: toolFiles.map((entry) => normalizePathForRepoRoot(entry, options.cwd)).filter((entry) => !isPromptScopeDriftExempt(entry)) }) : null;
    // enforceHostBlock exits 2: hosts such as Claude Code run the tool anyway on any other non-zero code.
    if (siblingConflict && siblingConflict.files.length > 0) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_TOOL_SCOPE_DRIFT_BLOCKED', 'This file is locked by a task another subagent in this conversation claimed.', { editor: options.editor, blockedFiles: siblingConflict.files, lockedByTaskIds: siblingConflict.taskIds, agentId: hookIdentity.agentId, nextStep: 'Leave the file to its owner, or hand the change back to the main conversation.' })], evidence: { action: 'hook pre-tool', editor: options.editor, toolName: options.toolName, toolFiles, siblingConflict, hookIdentity, enforceHostBlock: true } });
    }
    if (directionLockDriftFiles.length > 0) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_TOOL_SCOPE_DRIFT_BLOCKED', 'Tool edit scope drifted away from the active ATM task direction lock.', { editor: options.editor, blockedFiles: directionLockDriftFiles, activeTaskIds: activeDirectionLocks.map((lock) => lock.taskId),
                    scopePaths: directionLockAllowedPaths.slice(0, 40), nextStep: 'Finish or release the active task direction lock before editing unrelated files.' })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, directionLockDriftFiles, activeDirectionLocks, frameworkStatus: status }
        });
    }
    if (promptScopedQuickfixRequired) {
        const requiredCommand = `node atm.mjs next --claim --actor <id> --prompt ${quoteHookCliValue(options.prompt ?? '<current user prompt>')} --json`;
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_CHANNEL_REQUIRED', 'This looks like a small targeted fix; let ATM establish the fast quickfix channel before editing.', { editor: options.editor,
                    nextStep: requiredCommand })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, requiredCommand, frameworkStatus: status }
        });
    }
    if (promptScopedClaimRequired) {
        const requiredCommand = `node atm.mjs next --claim --actor <id> --prompt ${quoteHookCliValue(promptScopedContext.taskIntent?.userPrompt ?? options.prompt ?? '<current user prompt>')} --json`;
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_TASK_DIRECTION_LOCK_REQUIRED', 'Prompt-scoped task work is blocked until ATM claims the selected task or queue head.', {
                    editor: options.editor, selectedTaskIds: promptScope?.selectedTasks.map((task) => task.workItemId) ?? [], nextStep: requiredCommand
                })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, promptScopedContext, requiredCommand, frameworkStatus: status }
        });
    }
    if (promptScopedPlanningMirrorDriftFiles.length > 0) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_PLANNING_MIRROR_BLOCKED', 'Prompt-scoped target work cannot create a local planning mirror directory. Planning context is read-only until a task explicitly declares mirror/import work.', { editor: options.editor,
                    blockedFiles: promptScopedPlanningMirrorDriftFiles, selectedTaskIds: promptScope?.selectedTasks.map((task) => task.workItemId) ?? [], planningMirrorPaths: promptScopedPlanningMirrorPaths.slice(0, 20), nextStep: 'Stay inside targetWork.allowedFiles, or add explicit allow_planning_mirror metadata if this task really needs a planning mirror/import.' })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor,
                toolName: options.toolName, toolFiles, promptScopedPlanningMirrorDriftFiles, promptScopedContext, promptScopedPlanningMirrorPaths, frameworkStatus: status }
        });
    }
    if (promptScopeDriftFiles.length > 0) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_TOOL_SCOPE_DRIFT_BLOCKED', 'Tool edit scope drifted away from the prompt-scoped task route; narrow edits to the selected task scope or refine the prompt.', { editor: options.editor, blockedFiles: promptScopeDriftFiles,
                    selectedTaskIds: promptScope?.selectedTasks.map((task) => task.workItemId) ?? [], scopePaths: promptScopedAllowedPaths.slice(0, 40), nextStep: 'node atm.mjs next --prompt "<more specific prompt with task id or plan path>" --json' })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, promptScopeDriftFiles, promptScopedContext, promptScopedAllowedPaths,
                frameworkStatus: status }
        });
    }
    // ATM-BUG-2026-08-13-003: the specific scope guards above run first on purpose.
    // This gate is the backstop, and its generic code must not stand in for the
    // blocker that actually understands why an edit is wrong. Every branch here is a
    // deny either way, so the ordering changes which code is reported, never whether
    // the edit is allowed.
    if (activeWorkAdmission && !activeWorkAdmission.decision.ok) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', activeWorkAdmission.decision.code, 'Active task write is missing current work-admission coverage.', { taskId: activeDirectionLocks[0]?.taskId ?? null, reason: activeWorkAdmission.decision.reason })], evidence: {
                action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, workAdmission: activeWorkAdmission, frameworkStatus: status
            }
        });
    }
    const teamGateFindings = evaluateTeamPreToolGate({ cwd: options.cwd, actorId: process.env.ATM_ACTOR_ID ?? process.env.ATM_COMMIT_ACTOR_ID ?? options.editor, files: toolFiles, command: options.command, toolName: options.toolName });
    if (teamGateFindings.length > 0) {
        return makeResult({ ok: false, command: 'integration', cwd: options.cwd, messages: [message('error', 'ATM_TEAM_WRITE_SCOPE_EXCEEDED', 'Active Team run blocked a write outside the current file.write lease.', { editor: options.editor, findings: teamGateFindings, requiredCommand: teamGateFindings[0]?.requiredCommand ?? null, canonicalCode: 'ATM_TEAM_WRITE_SCOPE_EXCEEDED',
                    legacyEquivalentCode: 'ATM_TEAM_WRITE_SCOPE_OUT_OF_BOUNDS' })], evidence: { action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, teamGateFindings, frameworkStatus: status }
        });
    }
    return makeResult({ ok: true, command: 'integration', cwd: options.cwd, messages: [message('info', gitCommitIntent ? 'ATM_INTEGRATION_PRE_TOOL_DEFER_TO_GIT_HOOK' : 'ATM_INTEGRATION_PRE_TOOL_OK', gitCommitIntent ? 'Git commit intent detected; repository Git hook will run the full pre-commit gate.' : 'ATM pre-tool hook passed.', { editor: options.editor, criticalFiles, gitCommitIntent })], evidence: {
            action: 'hook pre-tool', hookIdentity, editor: options.editor, toolName: options.toolName, toolFiles, criticalFiles, gitCommitIntent, activeDirectionLocks, frameworkStatus: status, gitHooks
        }
    });
}
function parseHookInvocationArgs(argv, preloaded = {}) {
    const skipStdin = shouldSkipHookStdin(argv);
    const state = { cwd: process.cwd(), event: null, editor: null, prompt: null, toolName: null, command: null, files: [], targetRepo: null };
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === '--cwd' || arg === '--repo') {
            state.cwd = requireValue(argv, index, arg);
            index += 1;
            continue;
        }
        if (arg === '--editor') {
            state.editor = requireValue(argv, index, '--editor');
            index += 1;
            continue;
        }
        if (arg === '--prompt') {
            state.prompt = requireValue(argv, index, '--prompt');
            index += 1;
            continue;
        }
        if (arg === '--tool-name') {
            state.toolName = requireValue(argv, index, '--tool-name');
            index += 1;
            continue;
        }
        if (arg === '--command') {
            state.command = requireValue(argv, index, '--command');
            index += 1;
            continue;
        }
        if (arg === '--files') {
            state.files = requireValue(argv, index, '--files').split(',').map(normalizeRelativePath).filter(Boolean);
            index += 1;
            continue;
        }
        if (arg === '--target-repo') {
            state.targetRepo = requireValue(argv, index, '--target-repo');
            index += 1;
            continue;
        }
        if (arg === '--json' || arg === '--pretty' || arg === '--no-stdin')
            continue;
        if (arg !== 'pre-agent' && arg !== 'pre-tool') {
            throw new CliError('ATM_CLI_USAGE', 'integration hook supports only: pre-agent | pre-tool', { exitCode: 2 });
        }
        state.event = arg;
    }
    if (!state.event) {
        throw new CliError('ATM_CLI_USAGE', 'integration hook requires an event: pre-agent | pre-tool', { exitCode: 2 });
    }
    const stdinPayload = skipStdin ? null : 'stdinPayload' in preloaded ? preloaded.stdinPayload : readOptionalStdinJson(skipStdin);
    const payloadEditor = readStringPath(stdinPayload, ['editor', 'editorId', 'source']);
    const payloadTargetRepo = readStringPath(stdinPayload, ['targetRepo', 'target_repo', 'repository', 'repoPath', 'repo_path']);
    return { cwd: path.resolve(state.cwd), event: state.event, editor: normalizeAdapterId(state.editor ?? payloadEditor ?? 'unknown'), prompt: state.prompt ?? readStringPath(stdinPayload, ['prompt', 'userPrompt', 'transcript']),
        toolName: state.toolName ?? readStringPath(stdinPayload, ['toolName', 'tool_name', 'name']), command: state.command ?? extractCommandFromPayload(stdinPayload), files: state.files, targetRepo: state.targetRepo ?? payloadTargetRepo, stdinPayload };
}
function createCopilotHookFiles() {
    const content = { schemaId: 'atm.copilotFrameworkDevelopmentHooks.v1', hookContractVersion, hookProvider, marker: hookMarker, frameworkDevelopmentWakeMode: 'auto', mandatoryForFrameworkRepo: true, hooks: [{ event: 'sessionStart', command: 'node atm.mjs integration hook pre-agent --editor copilot --json', blocking: false }, { event: 'userPromptSubmitted',
                command: 'node atm.mjs integration hook pre-agent --editor copilot --json', blocking: false }, { event: 'preToolUse', command: 'node atm.mjs integration hook pre-tool --editor copilot --json', blocking: true }
        ] };
    return [{ path: '.github/hooks/atm-framework-development.json', content: `${JSON.stringify(content, null, 2)}\n` }];
}
function createClaudeHookFiles(root) {
    const settingsPath = path.join(root, '.claude', 'settings.json');
    const currentSettings = readJsonIfExists(settingsPath) ?? {};
    const settings = currentSettings;
    const hooks = typeof settings.hooks === 'object' && settings.hooks !== null && !Array.isArray(settings.hooks) ? settings.hooks : {};
    settings.hooks = { ...hooks, UserPromptSubmit: mergeClaudeHookEntries(hooks.UserPromptSubmit, 'node atm.mjs integration hook pre-agent --editor claude-code --json'),
        PreToolUse: mergeClaudeHookEntries(hooks.PreToolUse, 'node atm.mjs integration hook pre-tool --editor claude-code --json'), Stop: mergeClaudeHookEntries(hooks.Stop, 'node atm.mjs tasks audit --json') };
    settings.atmIntegrationHooks = { hookContractVersion, hookProvider, marker: hookMarker, frameworkDevelopmentWakeMode: 'auto', mandatoryForFrameworkRepo: true };
    return [{ path: '.claude/settings.json', content: `${JSON.stringify(settings, null, 2)}\n` }];
}
function mergeClaudeHookEntries(existing, command) {
    const existingEntries = Array.isArray(existing) ? existing : [];
    const alreadyPresent = JSON.stringify(existingEntries).includes(command);
    if (alreadyPresent)
        return existingEntries;
    return [...existingEntries, { matcher: '*', hooks: [{
                    type: 'command', command
                }
            ] }
    ];
}
function patchIntegrationManifestWithHookContract(root, adapterId, installedHookFiles) {
    const manifestPath = path.join(root, '.atm', 'integrations', `${adapterId}.manifest.json`);
    if (!existsSync(manifestPath))
        return;
    const manifest = readJsonIfExists(manifestPath);
    if (!manifest)
        return;
    const updatedManifest = { ...manifest, hookContractVersion, hookProvider, supportedHookEvents: adapterHookEvents[adapterId] ?? [], installedHookFiles, frameworkDevelopmentWakeMode: 'auto', mandatoryForFrameworkRepo: true };
    writeFileSync(manifestPath, `${JSON.stringify(updatedManifest, null, 2)}\n`, 'utf8');
}
function inspectEditorHookFile(root, relativePath, adapterId) {
    const absolutePath = path.join(root, relativePath);
    if (!existsSync(absolutePath)) {
        return { path: relativePath, present: false, markerPresent: false, sha256: null };
    }
    const text = readFileSync(absolutePath, 'utf8');
    const expectedCommand = adapterId === 'copilot' ? 'node atm.mjs integration hook pre-tool --editor copilot --json' : 'node atm.mjs integration hook pre-tool --editor claude-code --json';
    return { path: relativePath, present: true, markerPresent: text.includes(hookMarker) && text.includes(hookContractVersion) && text.includes(expectedCommand), sha256: `sha256:${createHash('sha256').update(text).digest('hex')}` };
}
function extractPromptSignals(prompt) {
    const signals = [];
    const lowered = prompt.toLowerCase();
    if (/\batm\b|ai-atomic-framework|atomic framework/.test(lowered))
        signals.push('prompt:atm-framework');
    if (/\bpackages\/|packages\\|packages\/core|packages\/cli/.test(lowered))
        signals.push('prompt:packages');
    if (/\bframework-development\b|框架開發|治理/.test(lowered))
        signals.push('prompt:framework-development');
    if (/\bhook\b|pre-commit|pre-tool|pre-agent/.test(lowered))
        signals.push('prompt:hooks');
    if (/\b(?:TASK|ATM)-[A-Z0-9][A-Z0-9-]*-\d{2,}(?:-[A-Z0-9][A-Z0-9-]*)*\b/i.test(prompt))
        signals.push('prompt:task-id');
    if (/任務卡|task\s*card|計畫書/i.test(prompt))
        signals.push('prompt:task-scope');
    return uniqueSorted(signals);
}
function extractFilesFromPayload(value) {
    const files = [];
    const visit = (candidate) => {
        if (!candidate || typeof candidate !== 'object')
            return;
        if (Array.isArray(candidate)) {
            for (const entry of candidate)
                visit(entry);
            return;
        }
        const record = candidate;
        for (const key of ['file_path', 'filePath', 'path', 'target_file', 'targetFile']) {
            if (typeof record[key] === 'string')
                files.push(normalizeRelativePath(record[key]));
        }
        for (const key of ['files', 'paths']) {
            if (Array.isArray(record[key])) {
                for (const entry of record[key]) {
                    if (typeof entry === 'string')
                        files.push(normalizeRelativePath(entry));
                    else
                        visit(entry);
                }
            }
        }
        for (const key of ['tool_input', 'toolInput', 'input', 'arguments', 'edits'])
            visit(record[key]);
    };
    visit(value);
    return uniqueSorted(files.filter(Boolean));
}
function extractCommandFromPayload(value) { return readStringPath(value, ['command', 'cmd', 'script', 'bash', 'shell_command']) ?? readStringPath(value, ['tool_input.command', 'toolInput.command', 'input.command', 'arguments.command']); }
function extractFilesFromCommand(command) {
    const matches = command.match(/[A-Za-z0-9_.@:/\\-]+\.(?:tsx|ts|mjs|json|yaml|yml|ps1|js|md|sh)/g) ?? [];
    return uniqueSorted(matches.map(normalizeRelativePath));
}
function frameworkDevelopmentInstructions() {
    return ['Run node atm.mjs next --prompt "<current user prompt>" --json, then run the returned claim command before changing framework critical files.', 'Do not hand-edit task status to done.', 'Do not use static JSON reports as completion evidence without commandRuns/stdout hashes.', 'Let node atm.mjs hook pre-commit --json and guard commit-range enforce the final gate.'
    ];
}
function quoteHookCliValue(value) {
    const trimmed = value.length > 240 ? `${value.slice(0, 240)}...` : value;
    return `"${trimmed.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}
function shouldSkipHookStdin(argv) {
    if (argv.includes('--no-stdin'))
        return true;
    const envValue = process.env.ATM_HOOK_NO_STDIN;
    return envValue === '1' || envValue === 'true';
}
/**
 * CLI entry reader. Collects piped stdin on the event loop until EOF, bounded by
 * a timeout so an idle inherited pipe cannot hang the hook. The synchronous
 * reader below races a 50ms poll against node child start-up, which loses on
 * Windows and silently drops the editor payload (tool name, files, command).
 */
export function readHookInvocationStdinPayload(argv) {
    if (shouldSkipHookStdin(argv))
        return Promise.resolve(null);
    // The onefile launcher reads stdin for its fast path and hands the text on.
    const preread = globalThis.__atmHookStdinText;
    if (preread !== undefined)
        return Promise.resolve(parseStdinJsonFromText(preread));
    if (process.stdin.isTTY)
        return Promise.resolve(null);
    const configured = Number(process.env.ATM_HOOK_STDIN_TIMEOUT_MS);
    const timeoutMs = Number.isFinite(configured) && configured > 0 ? configured : HOOK_STDIN_ASYNC_TIMEOUT_MS;
    return new Promise((resolve) => {
        const stdin = process.stdin;
        const chunks = [];
        let settled = false;
        const onData = (chunk) => { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); };
        const finish = () => { if (settled)
            return; settled = true; clearTimeout(timer); stdin.off('data', onData); stdin.off('end', finish); stdin.off('error', finish); try {
            stdin.pause();
            stdin.destroy();
        }
        catch { } resolve(parseStdinJsonFromText(Buffer.concat(chunks).toString('utf8'))); };
        const timer = setTimeout(finish, timeoutMs);
        stdin.on('data', onData);
        stdin.once('end', finish);
        stdin.once('error', finish);
        stdin.resume();
    });
}
/** Read optional JSON from piped stdin; exported for regression tests. */
export function readOptionalStdinJson(skipStdin = false) { if (skipStdin || shouldSkipHookStdin([]))
    return null; if (process.stdin.isTTY)
    return null; return readPipedStdinJsonSync(); }
function readPipedStdinJsonSync() {
    if (hasNonBlockingStdinSupport()) {
        return readPipedStdinJsonSyncNonBlocking();
    }
    return readPipedStdinJsonSyncWithTimedFallback();
}
function readPipedStdinJsonSyncNonBlocking() {
    const scratch = Buffer.alloc(HOOK_STDIN_CHUNK_BYTES);
    const chunks = [];
    const deadline = Date.now() + HOOK_STDIN_POLL_MS;
    try {
        setStdinBlocking(false);
        while (Date.now() < deadline) {
            let bytesRead = 0;
            try {
                bytesRead = readStdinBytes(scratch);
            }
            catch (error) {
                const code = error.code;
                if (code === 'EAGAIN' || code === 'EWOULDBLOCK') {
                    Atomics.wait(hookStdinSleepBuffer, 0, 0, 1);
                    continue;
                }
                return null;
            }
            if (bytesRead > 0) {
                chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
                drainAvailableStdin(scratch, chunks);
                break;
            }
            Atomics.wait(hookStdinSleepBuffer, 0, 0, 1);
        }
        return parseStdinJsonFromText(chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : '');
    }
    catch {
        return null;
    }
    finally {
        try {
            setStdinBlocking(true);
        }
        catch { }
    }
}
function readPipedStdinJsonSyncWithTimedFallback() {
    const deadline = Date.now() + HOOK_STDIN_POLL_MS;
    while (Date.now() < deadline) {
        if ((process.stdin.readableLength ?? 0) > 0)
            break;
        if (process.stdin.readableEnded)
            break;
        Atomics.wait(hookStdinSleepBuffer, 0, 0, 1);
    }
    if ((process.stdin.readableLength ?? 0) > 0) {
        return parseStdinJsonFromRead(() => readFileSync(0, 'utf8'));
    }
    const fromChild = readStdinViaTimedChild(HOOK_STDIN_POLL_MS);
    if (fromChild !== null) {
        return parseStdinJsonFromText(fromChild);
    }
    if (process.stdin.readableEnded) {
        return parseStdinJsonFromRead(() => readFileSync(0, 'utf8'));
    }
    return null;
}
function readStdinViaTimedChild(timeoutMs) {
    const result = spawnSync(process.execPath, ['--strip-types', '-e', 'import { readFileSync } from "node:fs"; process.stdout.write(readFileSync(0, "utf8"));'], { stdio: ['inherit', 'pipe', 'pipe'], timeout: timeoutMs, encoding: 'utf8', windowsHide: true, maxBuffer: HOOK_STDIN_CHUNK_BYTES });
    if (result.error) {
        const code = result.error.code;
        if (code === 'ETIMEDOUT')
            return null;
    }
    if (result.status !== 0)
        return null;
    const text = (result.stdout ?? '').trim();
    return text.length > 0 ? text : null;
}
function drainAvailableStdin(scratch, chunks) {
    while (true) {
        try {
            const bytesRead = readStdinBytes(scratch);
            if (bytesRead > 0) {
                chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
                continue;
            }
            break;
        }
        catch (error) {
            const code = error.code;
            if (code === 'EAGAIN' || code === 'EWOULDBLOCK')
                break;
            return;
        }
    }
}
function parseStdinJsonFromRead(readText) {
    try {
        return parseStdinJsonFromText(readText());
    }
    catch {
        return null;
    }
}
function parseStdinJsonFromText(text) {
    const trimmed = text.trim();
    if (!trimmed)
        return null;
    try {
        return JSON.parse(trimmed);
    }
    catch {
        return null;
    }
}
function stringifyPayload(value) { return value ? JSON.stringify(value) : ''; }
function readStringPath(value, keys) {
    for (const key of keys) {
        const parts = key.split('.');
        let current = value;
        for (const part of parts) {
            if (!current || typeof current !== 'object' || Array.isArray(current)) {
                current = null;
                break;
            }
            current = current[part];
        }
        if (typeof current === 'string' && current.trim().length > 0)
            return current.trim();
    }
    return null;
}
function readIntegrationManifestIfExists(root, adapterId) { return readJsonIfExists(path.join(root, '.atm', 'integrations', `${adapterId}.manifest.json`)); }
function readJsonIfExists(filePath) {
    if (!existsSync(filePath))
        return null;
    try {
        return JSON.parse(readFileSync(filePath, 'utf8'));
    }
    catch {
        return null;
    }
}
function normalizeAdapterId(value) {
    const normalized = value.trim().toLowerCase().replace(/[_\s]+/g, '-');
    if (normalized.includes('copilot'))
        return 'copilot';
    if (normalized.includes('claude'))
        return 'claude-code';
    if (normalized.includes('cursor'))
        return 'cursor';
    if (normalized.includes('gemini'))
        return 'gemini';
    if (normalized.includes('codex'))
        return 'codex';
    if (normalized.includes('antigravity'))
        return 'antigravity';
    return normalized;
}
function normalizeRelativePath(value) { return String(value ?? '').replace(/\\/g, '/').replace(/^\.\//, '').trim(); }
function normalizePathForFrameworkRoot(value, frameworkRoot) {
    const raw = String(value ?? '').trim();
    if (!raw)
        return '';
    const normalizedRoot = path.resolve(frameworkRoot).replace(/\\/g, '/').toLowerCase();
    if (path.isAbsolute(raw)) {
        const normalizedAbsolute = path.resolve(raw).replace(/\\/g, '/');
        if (normalizedAbsolute.toLowerCase().startsWith(`${normalizedRoot}/`)) {
            return normalizedAbsolute.slice(normalizedRoot.length + 1);
        }
    }
    const normalized = normalizeRelativePath(raw);
    const lowered = normalized.toLowerCase();
    if (lowered.startsWith(`${normalizedRoot}/`)) {
        return normalized.slice(normalizedRoot.length + 1);
    }
    return normalized;
}
function normalizePathForRepoRoot(value, repoRoot) {
    const raw = String(value ?? '').trim();
    if (!raw)
        return '';
    if (path.isAbsolute(raw)) {
        const normalizedAbsolute = path.resolve(raw);
        const relative = path.relative(path.resolve(repoRoot), normalizedAbsolute);
        if (!relative.startsWith('..') && !path.isAbsolute(relative)) {
            return normalizeRelativePath(relative);
        }
    }
    return normalizeRelativePath(raw);
}
/**
 * The inferred target repository only matters for planning-closure files and for
 * paths that are framework-critical relative to it. Finding it reads the whole
 * task ledger, so skip that when no declared file can be either.
 */
function targetRepoCanChangeVerdict(files, cwd) {
    return files.some((entry) => {
        const relative = normalizePathForRepoRoot(entry, cwd);
        if (isPlanningClosureSurface(relative) || isAtmCriticalNonDocSurface(relative))
            return true;
        if (!path.isAbsolute(relative))
            return false;
        const segments = relative.split('/');
        return segments.some((_, index) => isAtmCriticalNonDocSurface(segments.slice(index).join('/'))) && path.relative(path.resolve(cwd), path.resolve(relative)).startsWith('..');
    });
}
function isPlanningClosureSurface(value) {
    const normalized = normalizeRelativePath(value).toLowerCase();
    return normalized.endsWith('.task.md') || normalized.startsWith('.atm/history/tasks/') || normalized.startsWith('.atm/history/task-events/') || normalized.startsWith('.atm/history/evidence/') || normalized.startsWith('atomic_workbench/evidence/') || normalized.startsWith('atomic_workbench/reports/');
}
function isProtectedAtmManagedStatePath(value) {
    const normalized = normalizeRelativePath(value).toLowerCase();
    return normalized.startsWith('.atm/history/tasks/') || normalized.startsWith('.atm/history/task-events/') || normalized.startsWith('.atm/history/evidence/') || normalized.startsWith('.atm/runtime/locks/') || normalized.startsWith(`${agentClaimBindingDirectory}/`) || normalized.startsWith('.atm/runtime/task-direction-locks/') || normalized.startsWith('.atm/runtime/batch-runs/')
        || normalized.startsWith('.atm/runtime/task-queues/') || normalized.startsWith('.atm/runtime/cache/task-scan-index') || normalized === '.atm/runtime/current-task.json' || normalized === '.atm/runtime/guidance/active-session.json';
}
function isProtectedAtmLedgerStatePath(value) {
    const normalized = normalizeRelativePath(value).toLowerCase();
    return normalized.startsWith('.atm/history/tasks/') || normalized.startsWith('.atm/history/task-events/') || normalized.startsWith('.atm/history/evidence/');
}
function isRuntimeLockStatePath(value) { return normalizeRelativePath(value).toLowerCase().startsWith('.atm/runtime/locks/'); }
function isStaticEvidenceArtifactPath(value) {
    const normalized = normalizeRelativePath(value).toLowerCase();
    if (normalized.startsWith('atomic_workbench/evidence/') && normalized.endsWith('.json')) {
        return true;
    }
    if (normalized.startsWith('atomic_workbench/reports/') && normalized.endsWith('.json')) {
        return true;
    }
    return false;
}
const stageOnlyOverridePhrase = 'ATM-STAGE-OVERRIDE-I-UNDERSTAND-THIS-MAY-DISRUPT-ANOTHER-ACTIVE-AGENT';
const destructiveOverridePhrase = 'ATM-DESTRUCTIVE-GIT-OVERRIDE-I-UNDERSTAND-THIS-CAN-DESTROY-ANOTHER-ACTIVE-AGENT-WORK';
/**
 * Adapter B of the RestrictedExecutionGateway. This adapter only tokenizes the
 * host command string; it holds no deny list of its own. Every "is this
 * dangerous" question is answered by the gateway so the Team worker adapter and
 * this pre-tool hook cannot drift apart.
 */
function evaluatePreToolExecution(command, editor, cwd) {
    const segments = splitCommandSegments(command);
    if (segments.length === 0)
        return null;
    const adapterCapability = describeRestrictedExecutionAdapterCapability(editor);
    for (const segment of segments) {
        const [executable, ...argv] = segment;
        if (!executable)
            continue;
        const evaluation = evaluateRestrictedExecution({ actor: process.env.ATM_ACTOR_ID ?? process.env.ATM_COMMIT_ACTOR_ID ?? editor, executionClass: 'editor-pre-tool', executable, argv, cwd, adapterCapability });
        if (evaluation.decision === 'deny')
            return evaluation;
    }
    return null;
}
function toRawGitMutationFinding(evaluation) {
    if (evaluation.reasonCode !== 'raw-git-mutation')
        return null;
    const riskLevel = evaluation.receipt.riskLevel === 'stage-only' ? 'stage-only' : evaluation.receipt.riskLevel === 'destructive' ? 'destructive' : 'governed-git-required';
    return { action: evaluation.receipt.normalizedArgvClass.length > 0 ? readGitActionFromReceipt(evaluation) : '', args: [], riskLevel, requiredCommand: evaluation.approvedAtmCommand, gatewayReasonCode: evaluation.reasonCode, receipt: evaluation.receipt,
        overridePolicy: { chatTextAccepted: false, stageOnlyPhrase: stageOnlyOverridePhrase, destructivePhrase: destructiveOverridePhrase, requiredLease: riskLevel === 'stage-only' ? 'atm git lease stage-override' : riskLevel === 'destructive' ? 'atm git lease destructive-override' : 'atm git governed-action' }
    };
}
function readGitActionFromReceipt(evaluation) {
    const match = /node atm\.mjs git (\w+)/.exec(evaluation.approvedAtmCommand);
    if (match?.[1] === 'commit' || match?.[1] === 'push')
        return match[1];
    return evaluation.receipt.riskLevel === 'stage-only' ? 'stage' : 'destructive';
}
function toRestrictedExecutionFinding(evaluation) {
    return { reasonCode: evaluation.reasonCode, requiredCommand: evaluation.approvedAtmCommand, executableClass: evaluation.receipt.executableClass, atmOnlyRouteNotice: ATM_ONLY_EXECUTION_ROUTE_NOTICE, receipt: evaluation.receipt,
        overridePolicy: { chatTextAccepted: false, environmentVariableAccepted: false } };
}
/**
 * Host commands arrive as one string. Split on shell chaining operators so a
 * dangerous segment cannot hide behind a benign leading command.
 */
function splitCommandSegments(command) {
    const tokens = tokenizeShellLike(command);
    if (tokens.length === 0)
        return [];
    const segments = [[]];
    for (const token of tokens) {
        if (token === '&&' || token === '||' || token === ';' || token === '|' || token === '&') {
            segments.push([]);
            continue;
        }
        segments[segments.length - 1].push(token);
    }
    return segments.filter((segment) => segment.length > 0);
}
// The runner token is an executable, not a declared source edit. The command
// owns clean-tree, expected-HEAD, ancestry, and receipt checks.
function isFrameworkBaseSyncInvocation(command) {
    if (!command || /[$`<>\n\r]/.test(command))
        return false;
    const segments = splitCommandSegments(command);
    if (segments.length !== 1)
        return false;
    const [executable, runner, group, action] = segments[0];
    return /^(node|node.exe)$/i.test(path.basename(executable ?? ''))
        && path.basename(runner ?? '') === 'atm.mjs' && group === 'upgrade' && action === 'base-sync';
}
function tokenizeShellLike(command) {
    if (!command?.trim())
        return [];
    const tokens = [];
    const pattern = /"([^"]*)"|'([^']*)'|(&&|\|\||[;|&])|([^\s;|&]+)/g;
    for (const match of command.matchAll(pattern)) {
        tokens.push(match[1] ?? match[2] ?? match[3] ?? match[4] ?? '');
    }
    return tokens.filter(Boolean);
}
function isAuthorizedAtmStateMutationCommand(command) {
    const normalized = String(command ?? '').trim().toLowerCase();
    if (!normalized)
        return false;
    return /\batm\.mjs\b/.test(normalized);
}
function isAuthorizedRuntimeLockMutationCommand(command) {
    const normalized = String(command ?? '').trim().toLowerCase();
    if (!normalized)
        return false;
    return /\batm\.mjs\b/.test(normalized);
}
function isAuthorizedStaticEvidenceArtifactCommand(command) {
    const normalized = String(command ?? '').trim().toLowerCase();
    if (!normalized)
        return false;
    return /\batm\.mjs\b/.test(normalized) || /\bnpm\s+run\s+validate:/i.test(normalized) || /\bnode\s+--strip-types\s+scripts\/validate-/i.test(normalized) || /\bnode\s+scripts\//i.test(normalized);
}
/**
 * Host tool intent table shared by the read-only fast path and the mutating
 * intent checks. Tools absent from the table are classified by command, and
 * default to mutating (fail closed).
 */
const hostToolIntentByName = {
    read: 'read-only', grep: 'read-only', glob: 'read-only', ls: 'read-only', list: 'read-only', search: 'read-only', view: 'read-only', open: 'read-only',
    edit: 'mutating', write: 'mutating', multiedit: 'mutating', notebookedit: 'mutating', bash: 'mutating', shell: 'mutating', terminal: 'mutating', powershell: 'mutating'
};
function classifyHostToolIntent(toolName) { return hostToolIntentByName[String(toolName ?? '').trim().toLowerCase()] ?? null; }
/**
 * A tool the table names read-only, carrying no shell command, cannot write a
 * file, stage, or commit. Every pre-tool deny is about writes, raw Git, or
 * restricted execution, so such a call skips repository inspection entirely.
 */
function isReadOnlyFastPathEligible(toolName, command) { return classifyHostToolIntent(toolName) === 'read-only' && !command?.trim(); }
function isMutatingToolIntent(toolName, command) {
    const toolIntent = classifyHostToolIntent(toolName);
    if (toolIntent === 'read-only')
        return false;
    if (toolIntent === 'mutating')
        return true;
    if (command) {
        const normalizedCommand = command.trim().toLowerCase();
        if (/^(git\s+status|git\s+log|git\s+show|rg\b|dir\b|ls\b|get-content\b|type\b|cat\b)/.test(normalizedCommand))
            return false;
        if (/\b(git\s+add|git\s+commit|set-content|add-content|out-file|new-item|move-item|copy-item|remove-item|apply_patch)\b/.test(normalizedCommand))
            return true;
    }
    return true;
}
function buildPromptScopedAllowedPaths(tasks) {
    const paths = [];
    for (const task of tasks) {
        const targetAllowedFiles = task.targetAllowedFiles ?? [];
        for (const entry of targetAllowedFiles.length > 0 ? targetAllowedFiles : task.scopePaths) {
            const normalized = normalizeRelativePath(entry);
            if (isTaskDirectionPathCandidate(normalized))
                paths.push(normalized);
        }
    }
    return uniqueSorted(paths);
}
function buildPromptScopedPlanningMirrorPaths(tasks) { return uniqueSorted(tasks.flatMap((task) => task.planningMirrorPaths ?? [])); }
function isPromptScopeDriftExempt(value) {
    const normalized = normalizeRelativePath(value).toLowerCase();
    return normalized.startsWith('.atm/history/task-events/') || normalized.startsWith('.atm/history/evidence/') || normalized.startsWith('.atm/runtime/locks/') || normalized === '.atm/history/tasks' || normalized === '.atm/history/evidence' || normalized === '.atm/history/task-events';
}
function isToolFileInPromptScope(filePath, scopePaths) {
    const normalizedFile = normalizeRelativePath(filePath).toLowerCase();
    return scopePaths.some((candidate) => matchesPromptScopePath(normalizedFile, candidate.toLowerCase()));
}
function matchesPromptScopePath(filePath, scopePath) {
    if (!scopePath)
        return false;
    if (scopePath.includes('*')) {
        const pattern = scopePath.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '::DOUBLE_STAR::').replace(/\*/g, '[^/]*').replace(/::DOUBLE_STAR::/g, '.*');
        return new RegExp(`^${pattern}$`, 'i').test(filePath);
    }
    if (filePath === scopePath)
        return true;
    if (scopePath.endsWith('/'))
        return filePath.startsWith(scopePath);
    const scopeHasExtension = /\.[a-z0-9]+$/i.test(scopePath);
    if (!scopeHasExtension)
        return filePath.startsWith(`${scopePath}/`);
    return false;
}
function uniqueSorted(values) { return [...new Set(values.map(normalizeRelativePath).filter(Boolean))].sort((left, right) => left.localeCompare(right)); }
function requireValue(argv, index, flag) {
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) {
        throw new CliError('ATM_CLI_USAGE', `integration hook command requires a value for ${flag}`, { exitCode: 2 });
    }
    return value;
}
