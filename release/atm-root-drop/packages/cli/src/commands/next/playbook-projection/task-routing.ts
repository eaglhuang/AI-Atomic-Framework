// @ts-nocheck
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { inspectIntegrationBootstrap } from '../../integration.ts';
import { inspectRuntimeAdapterReadiness } from '../../runtime-adapter-readiness.ts';
import { allowedGuidanceBootstrapCommands, blockedMutationCommands } from '../channel-strategy.ts';
import { parseMarkdownFrontmatter, normalizeTaskRouteStatus, normalizeOptionalTaskPath, normalizeSearchText, readStringArray } from '../intent-normalizers.ts';
import { type ImportedTaskQueue, type ImportedTaskSummary } from '../route-predicates.ts';
import { quoteCliToken, quoteCliValue, toTaskCandidateView, uniqueSorted } from '../view-projections.ts';
import { extractPathLikeStringsFromPrompt, isPathAllowedByScope } from '../../work-channels.ts';
import { makeResult, message, parseJsonText } from '../../shared.ts';
import { allowsPlanningMirror } from '../match-and-sort.ts';
import { buildPromptSuggestedRoutes, finalizeImportedTaskSummary, normalizeOptionalString } from '../route-resolution.ts';
import { buildNextMessages } from './message-assembly.ts';
import { buildTaskDeliveryPrinciple } from './channel-playbook.ts';
import { mentionsNotCurrentTask } from './active-work-summary.ts';
import { isLiveActiveClaim, parseClaimRecord } from '../../tasks/task-ledger-readers.ts';
import { derivePlanningMirrorGuardPaths } from '../../task-direction/support.ts';

function mapStatusToSlashCommandId(status: string): string {
  if (status === 'needs-bootstrap' || status === 'needs-onboarding-refresh') {
    return 'atm-next';
  }
  if (status === 'needs-guidance-start') {
    return 'atm-orient';
  }
  if (status === 'needs-evidence' || status === 'needs-validation' || status === 'blocked') {
    return 'atm-evidence';
  }
  if (status === 'needs-handoff') {
    return 'atm-handoff';
  }
  return 'atm-next';
}

export function buildAgentPackHint(status: string, command?: string | null, reason?: string | null) {
  return {
    slashCommandId: mapStatusToSlashCommandId(status),
    route: status,
    command: command ?? '',
    reason: reason ?? ''
  };
}

export function buildMirrorSyncNextAction(input: {
  readonly task: ImportedTaskSummary;
  readonly classification: TaskDeliveryClassification;
}): NextActionLike {
  const sourcePath = input.task.sourcePlanPath ?? '<source-task-card-path>';
  const hasActiveClaim = typeof input.task.activeClaimActorId === 'string' && input.task.activeClaimActorId.length > 0;
  const importCommand = `node atm.mjs tasks import --from ${quoteCliValue(sourcePath)} --write --force --json`;
  const dryRunCommand = `node atm.mjs tasks import --from ${quoteCliValue(sourcePath)} --dry-run --json`;

  if (hasActiveClaim) {
    return {
      status: 'task-mirror-sync-blocked',
      command: dryRunCommand,
      reason: `Task ${input.task.workItemId} has an active claim by actor ${input.task.activeClaimActorId}. Mirror-sync write is blocked to prevent claim/lock overwrite.`,
      recommendedChannel: 'mirror-sync' as const,
      riskLevel: 'high' as const,
      requiredCommand: null,
      deliveryClassification: input.classification,
      mirrorSync: {
        schemaId: 'atm.taskMirrorSync.v1',
        taskId: input.task.workItemId,
        targetRepo: input.classification.targetRepo,
        closureAuthority: input.classification.closureAuthority,
        planningRepo: input.classification.planningRepo,
        ledgerStatus: input.classification.ledgerStatus,
        sourceStatus: input.classification.sourceStatus,
        statusDivergence: input.classification.statusDivergence,
        sourcePlanPath: input.task.sourcePlanPath,
        ledgerMirrorPath: input.task.taskPath,
        recommendedCommandSequence: [
          `# WARNING: Active claim exists for ${input.task.activeClaimActorId}`,
          `# Release or handoff the task before performing a forced mirror write.`,
          dryRunCommand
        ],
        doNotDeliverHere: true
      },
      allowedCommands: [
        dryRunCommand,
        'node atm.mjs tasks audit --task <task-id> --json',
        'node atm.mjs framework-mode status --json'
      ],
      blockedCommands: [
        importCommand,
        'editing or staging this task\'s deliverables in the current repo',
        'node atm.mjs next --claim for this task in the current repo',
        'node atm.mjs tasks close for this task in the current repo'
      ]
    };
  }

  return {
    status: 'task-mirror-sync-required',
    command: input.classification.statusDivergence ? importCommand : dryRunCommand,
    reason: input.classification.reason,
    recommendedChannel: 'mirror-sync' as const,
    riskLevel: 'low' as const,
    requiredCommand: input.classification.statusDivergence ? importCommand : dryRunCommand,
    deliveryClassification: input.classification,
    mirrorSync: {
      schemaId: 'atm.taskMirrorSync.v1',
      taskId: input.task.workItemId,
      targetRepo: input.classification.targetRepo,
      closureAuthority: input.classification.closureAuthority,
      planningRepo: input.classification.planningRepo,
      ledgerStatus: input.classification.ledgerStatus,
      sourceStatus: input.classification.sourceStatus,
      statusDivergence: input.classification.statusDivergence,
      sourcePlanPath: input.task.sourcePlanPath,
      ledgerMirrorPath: input.task.taskPath,
      recommendedCommandSequence: input.classification.statusDivergence
        ? [
          importCommand,
          `git add ${quoteCliValue(input.task.taskPath)}`,
          `git commit -m "atm: sync ${input.task.workItemId} ledger mirror from planning source"`
        ]
        : [dryRunCommand],
      doNotDeliverHere: true
    },
    allowedCommands: [
      importCommand,
      dryRunCommand,
      'node atm.mjs tasks audit --task <task-id> --json',
      'node atm.mjs framework-mode status --json'
    ],
    blockedCommands: [
      'editing or staging this task\'s deliverables in the current repo',
      'node atm.mjs next --claim for this task in the current repo',
      'node atm.mjs tasks close for this task in the current repo',
      'creating evidence for non-existent deliverable files'
    ]
  };
}

type BatchPlaybookState = 'queue-preview' | 'queue-head-active' | 'repair-required';

interface ActiveTaskDivergence {
  readonly activeTask: ImportedTaskSummary;
  readonly reasons: readonly string[];
  readonly promptPaths: readonly string[];
  readonly mentionedOtherTaskIds: readonly string[];
}

export function buildActiveTaskDivergenceResult(input: {
  readonly cwd: string;
  readonly taskIntent: TaskIntent | null;
  // Divergence only needs to know whether the prompt selected a task scope, so an
  // unscoped prompt can be checked before the queue is inspected at all.
  readonly importedTaskQueue: ImportedTaskQueue | null;
  readonly integrationBootstrap: ReturnType<typeof inspectIntegrationBootstrap>;
  readonly runtimeAdapterReadiness: ReturnType<typeof inspectRuntimeAdapterReadiness>;
}) {
  const divergence = detectActiveTaskDivergence(input.cwd, input.taskIntent, input.importedTaskQueue);
  if (!divergence) return null;
  const activeTaskId = divergence.activeTask.workItemId;
  // Different work is not attached to the active task, but it is not a dead
  // end either: offer the same claimable routes as an unscoped prompt, plus
  // resuming the active task.
  const suggestedRoutes = [
    ...buildPromptSuggestedRoutes(input.taskIntent?.userPrompt?.trim() || 'the current request'),
    {
      when: `the request is really part of ${activeTaskId}: resume it as its owner`,
      channel: 'resume',
      command: divergence.activeTask.activeClaimActorId
        ? `node atm.mjs next --claim --actor ${quoteCliToken(divergence.activeTask.activeClaimActorId)} --task ${activeTaskId} --json`
        : `node atm.mjs next --claim --task ${activeTaskId} --json`
    }
  ];
  const openRoute = suggestedRoutes.find((route) => route.channel === 'task-card') ?? suggestedRoutes[0];
  const nextAction = {
    status: 'active-task-divergence-blocked',
    command: openRoute.command,
    reason: `the prompt appears to diverge from active task ${activeTaskId}; ATM will not attach new work to the active task silently. Claim the new work separately with suggestedRoutes, or resume ${activeTaskId}`,
    suggestedRoutes,
    activeTask: toTaskCandidateView(divergence.activeTask),
    divergence,
    decisionOptions: [
      'Open or import a new task card for the new work.',
      `Repair ${activeTaskId} metadata if the prompt really belongs to the active task.`,
      `Continue intentionally by naming ${activeTaskId} in the prompt.`
    ],
    allowedCommands: allowedGuidanceBootstrapCommands(),
    blockedCommands: blockedMutationCommands(),
    decisionTrail: [
      {
        check: 'route-status',
        result: 'blocked',
        reason: `ATM detected prompt divergence from active task ${activeTaskId}.`
      },
      {
        check: 'active-task-divergence',
        result: 'blocked',
        reason: divergence.reasons.join('; ')
      }
    ] satisfies NextDecisionTrailEntry[]
  };
  return makeResult({
    ok: false,
    command: 'next',
    cwd: input.cwd,
    messages: buildNextMessages(
      nextAction,
      null,
      input.integrationBootstrap,
      input.runtimeAdapterReadiness,
      message('error', 'ATM_NEXT_ACTIVE_TASK_DIVERGENCE_BLOCKED', `Prompt diverges from active task ${activeTaskId}; ATM refused to auto-attach it.`, {
        activeTaskId,
        reasons: divergence.reasons,
        promptPaths: divergence.promptPaths,
        mentionedOtherTaskIds: divergence.mentionedOtherTaskIds,
        remediation: nextAction.decisionOptions
      })
    ),
    evidence: {
      nextAction,
      taskIntent: input.taskIntent,
      importedTaskQueue: input.importedTaskQueue,
      activeTaskDivergence: divergence,
      integrationBootstrap: input.integrationBootstrap,
      runtimeAdapterReadiness: input.runtimeAdapterReadiness
    }
  });
}

export function detectActiveTaskDivergence(
  cwd: string,
  taskIntent: TaskIntent | null,
  importedTaskQueue: ImportedTaskQueue | null
): ActiveTaskDivergence | null {
  const prompt = taskIntent?.userPrompt?.trim() ?? '';
  if (!prompt) return null;
  if (importedTaskQueue?.promptScope && importedTaskQueue.promptScope.status !== 'not-found') return null;
  const activeTasks = readActiveClaimedTasks(cwd);
  if (activeTasks.length === 0) return null;
  const activeTaskIds = activeTasks.map((task) => task.workItemId.toUpperCase());
  const mentionedTaskIds = uniqueSorted([
    ...(taskIntent?.mentionedTaskIds ?? []),
    ...(taskIntent?.explicitTaskIds ?? [])
  ].map((taskId) => taskId.toUpperCase()));
  if (mentionedTaskIds.some((taskId) => activeTaskIds.includes(taskId))) return null;

  const reasons: string[] = [];
  const mentionedOtherTaskIds = mentionedTaskIds.filter((taskId) => !activeTaskIds.includes(taskId));
  if (mentionedOtherTaskIds.length > 0) {
    reasons.push(`prompt names other task id(s): ${mentionedOtherTaskIds.join(', ')}`);
  }
  if (mentionsNotCurrentTask(prompt)) {
    reasons.push('prompt explicitly says it is not the current active task');
  }
  const promptPaths = extractPathLikeStringsFromPrompt(prompt)
    .map((entry) => entry.replace(/\\/g, '/').replace(/^\.\//, '').trim())
    .filter((entry) => entry.length > 0);
  const activeScope = uniqueSorted(activeTasks.flatMap((task) => [
    ...task.scopePaths,
    ...task.targetAllowedFiles
  ]));
  // An active-task continuation may mention the external planning document that
  // authored the task.  It is read-only context, not a new target-repo write
  // scope, so compare it separately by canonical absolute path.
  const activePlanningPaths = activeTasks.flatMap((task) => {
    // Recognising a planning document in a prompt is independent of write
    // guarding: cards authored inside the target carry no mirror guard.
    const planningPaths = [
      ...task.planningReadOnlyPaths,
      ...task.planningMirrorPaths,
      ...task.planningReadOnlyPaths.flatMap(derivePlanningMirrorGuardPaths)
    ];
    const aliases = planningPaths.map((entry) => canonicalPromptPath(entry));
    if (task.planningRepo && path.isAbsolute(task.planningRepo)) {
      aliases.push(...planningPaths.map((entry) => canonicalPromptPath(path.relative(task.planningRepo!, entry))));
    }
    return aliases;
  }).filter(Boolean);
  const outsidePromptPaths = promptPaths.filter((entry) => {
    if (isPathAllowedByScope(entry, activeScope)) return false;
    return !activePlanningPaths.includes(canonicalPromptPath(entry));
  });
  if (outsidePromptPaths.length > 0) {
    reasons.push(`prompt path(s) are outside active task scope(s): ${outsidePromptPaths.join(', ')}`);
  }
  return reasons.length > 0
    ? { activeTask: activeTasks[0], reasons, promptPaths, mentionedOtherTaskIds }
    : null;
}

function canonicalPromptPath(value: string): string {
  const normalized = value.replace(/\\/g, '/').trim();
  return path.isAbsolute(normalized) ? path.normalize(normalized).replace(/\\/g, '/').toLowerCase() : normalized.toLowerCase();
}

function readActiveClaimedTasks(cwd: string): ImportedTaskSummary[] {
  const taskStorePath = path.join(cwd, '.atm', 'history', 'tasks');
  if (!existsSync(taskStorePath)) return [];
  const nowIso = new Date().toISOString();
  return readdirSync(taskStorePath)
    .filter((entry) => entry.endsWith('.json'))
    .flatMap((entry): ImportedTaskSummary[] => {
      const filePath = path.join(taskStorePath, entry);
      try {
        const parsed = parseJsonText(readFileSync(filePath, 'utf8')) as Record<string, unknown>;
        const workItemId = normalizeOptionalString(parsed.workItemId ?? parsed.id);
        if (!workItemId || normalizeTaskRouteStatus(normalizeOptionalString(parsed.status) ?? '') !== 'running') return [];
        const claimRecord = parsed.claim && typeof parsed.claim === 'object' && !Array.isArray(parsed.claim)
          ? parsed.claim as Record<string, unknown>
          : {};
        if (claimRecord.state !== 'active') return [];
        // Lease freshness comes from the canonical lifecycle predicate: an
        // expired lease is not a live claim and must not block other work.
        const parsedClaim = parseClaimRecord(claimRecord);
        if (parsedClaim && !isLiveActiveClaim(parsedClaim, nowIso)) return [];
        const source = parsed.source && typeof parsed.source === 'object' && !Array.isArray(parsed.source)
          ? parsed.source as Record<string, unknown>
          : {};
        return [finalizeImportedTaskSummary({
          workItemId,
          title: normalizeOptionalString(parsed.title) ?? workItemId,
          status: normalizeOptionalString(parsed.status) ?? 'running',
          closedAt: normalizeOptionalString(parsed.closedAt ?? parsed.closed_at),
          closedByActor: normalizeOptionalString(parsed.closedByActor ?? parsed.closed_by_actor),
          closurePacket: normalizeOptionalString(parsed.closurePacket ?? parsed.closure_packet),
          lastTransitionId: normalizeOptionalString(parsed.lastTransitionId ?? parsed.last_transition_id),
          lastTransitionAt: normalizeOptionalString(parsed.lastTransitionAt ?? parsed.last_transition_at),
          milestone: normalizeOptionalString(parsed.milestone),
          dependencies: readStringArray(parsed.dependencies),
          taskPath: path.relative(cwd, filePath).replace(/\\/g, '/'),
          format: 'json',
          sourcePlanPath: normalizeOptionalString(source.planPath ?? parsed.planPath ?? parsed.plan_path),
          nearbyPlanPaths: [],
          scopePaths: uniqueSorted([
            ...readStringArray(parsed.scope),
            ...readStringArray(parsed.scopePaths),
            ...readStringArray(parsed.files),
            ...readStringArray(claimRecord.files)
          ]),
          outOfScope: readStringArray(parsed.outOfScope ?? parsed.out_of_scope),
          targetRepo: normalizeOptionalString(parsed.target_repo ?? parsed.targetRepo),
          planningRepo: normalizeOptionalString(parsed.planning_repo ?? parsed.planningRepo),
          allowPlanningMirror: allowsPlanningMirror(parsed),
          closureAuthority: normalizeOptionalString(parsed.closure_authority ?? parsed.closureAuthority),
          activeClaimActorId: normalizeOptionalString(claimRecord.actorId),
          activeClaimLaneSessionId: (() => {
            const lane = claimRecord.laneSession;
            if (!lane || typeof lane !== 'object' || Array.isArray(lane)) return null;
            return normalizeOptionalString((lane as Record<string, unknown>).laneSessionId);
          })(),
          activeClaimIntent: normalizeOptionalString(claimRecord.intent) ?? 'write'
        }, cwd)];
      } catch {
        return [];
      }
    });
}
