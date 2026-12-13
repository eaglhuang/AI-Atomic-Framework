export declare const ATM_ERROR_CODE_REGISTRY_DIGEST: "sha256:70555f0e85d29ecaf03f3dfdae366681b02a9e3ae281f066907ca9bd35625455";
export declare const ATM_ERROR_CODE_REGISTRY: {
    readonly schemaId: "atm.errorCodeRegistry.v1";
    readonly specVersion: "0.1.0";
    readonly entries: readonly [{
        readonly code: "ATM_BATCH_PLAN_DIGEST_MISMATCH";
        readonly category: "batch";
        readonly shortDescription: "A durable plan batch run resume observed a plan digest that differs from the pinned run digest.";
        readonly commonCauses: readonly ["The plan file or member task list changed after the batch run was started.", "A coordinator attempted to resume an old batch id against a newer plan revision.", "The operator intentionally amended the plan but did not acknowledge the new digest."];
        readonly remediation: readonly ["Inspect the current batch run with node atm.mjs batch status --batch <id> --json.", "If the plan change is intentional, rerun the plan execution command with an explicit accept-plan-change flag once implemented.", "Otherwise restore the original plan/task set before resuming the batch run."];
        readonly retryable: true;
        readonly requiresHumanApproval: true;
        readonly relatedCommands: readonly ["node atm.mjs batch status --batch <id> --json", "node atm.mjs batch plan-start --actor <actor> --plan <path> --task <id> --json"];
        readonly sourceOwner: "packages/core/src/batch/plan-run-journal.ts";
    }, {
        readonly code: "ATM_BATCH_RUN_EVENT_JOURNAL_INVALID";
        readonly category: "batch";
        readonly shortDescription: "A durable plan batch run journal event could not be appended or read as a valid append-only event.";
        readonly commonCauses: readonly ["The requested batch id does not have a runtime batch-run record.", "The journal contains malformed JSONL or an event with a conflicting idempotency key.", "Runtime batch-run files were manually edited instead of using the batch command surface."];
        readonly remediation: readonly ["Run node atm.mjs batch status --batch <id> --json to inspect the active run.", "Recreate the plan batch run if the runtime journal is corrupted.", "Do not hand-edit .atm/runtime/batch-runs/*.journal.jsonl."];
        readonly retryable: false;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs batch plan-journal --actor <actor> --batch <id> --kind <event> --json", "node atm.mjs batch status --batch <id> --json"];
        readonly sourceOwner: "packages/core/src/batch/plan-run-journal.ts";
    }, {
        readonly code: "ATM_BATCH_PLANNING_CLOSEBACK_CONFLICT";
        readonly category: "batch";
        readonly shortDescription: "A plan-level batch closeback compare-and-swap seal conflicted with the planning mirror state.";
        readonly commonCauses: readonly ["The external planning card changed after the batch run pinned its plan digest.", "Another coordinator closed or amended a planning mirror card first.", "The closeback seal references stale planning content."];
        readonly remediation: readonly ["Refresh the planning mirror status and compare the seal digest.", "Resume the batch only after resolving the planning-card amendment or closeback order.", "Keep target-repo closure and planning mirror closeback in one governed saga."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs taskflow close --task <task-id> --json", "node atm.mjs batch status --batch <id> --json"];
        readonly sourceOwner: "packages/cli/src/commands/batch/implementation.ts";
    }, {
        readonly code: "ATM_BATCH_PUSH_DIVERGED";
        readonly category: "git-governance";
        readonly shortDescription: "A batch run cannot fast-forward its target branch because the remote branch diverged.";
        readonly commonCauses: readonly ["Another lane pushed to the protected branch while the batch run was preparing commits.", "The local branch is behind origin/main or origin/master.", "A coordinator attempted to publish stale plan-run commits without revalidating the head."];
        readonly remediation: readonly ["Fetch and inspect the divergence before retrying the push.", "Use the governed git admission flow once available for batch-level divergence recovery.", "Rerun required validators after reconciling the branch head."];
        readonly retryable: false;
        readonly requiresHumanApproval: true;
        readonly relatedCommands: readonly ["git fetch origin", "node atm.mjs batch status --batch <id> --json"];
        readonly sourceOwner: "packages/cli/src/commands/batch/implementation.ts";
    }, {
        readonly code: "ATM_CLAIM_FOREIGN_UNSTAGED_WIP";
        readonly category: "claim-admission";
        readonly shortDescription: "A candidate claim intersects foreign or unowned dirty WIP in the shared worktree.";
        readonly commonCauses: readonly ["Another lane has uncommitted changes in the task's code scope.", "A previous agent or editor left unstaged or staged changes without an active task owner.", "The candidate task scope includes a code file already dirty in the shared worktree."];
        readonly remediation: readonly ["Ask the owning lane to commit, close, release, or hand off before claiming the overlapping code scope.", "If ownership is unowned, inspect the dirty file and either bind it to the right task or clear it through a governed cleanup.", "Docs-only or ledger-only claims can proceed because this gate applies only to candidate code scope."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks status --task <task-id> --json", "node atm.mjs lane status --json", "node atm.mjs broker status --json"];
        readonly sourceOwner: "packages/cli/src/commands/next/foreign-dirty-wip-admission.ts";
    }, {
        readonly code: "ATM_LANE_ADOPT_ACTOR_REQUIRED";
        readonly category: "lane-session";
        readonly shortDescription: "lane adopt requires an explicit actor id.";
        readonly commonCauses: readonly ["lane adopt was invoked without --actor and ATM_ACTOR_ID was unset."];
        readonly remediation: readonly ["Rerun with --actor <actor-id> or export ATM_ACTOR_ID before adopting."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane adopt <lane-id> --actor <actor> --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane.ts";
    }, {
        readonly code: "ATM_LANE_ADOPT_TOKEN_MISMATCH";
        readonly category: "lane-session";
        readonly shortDescription: "The provided handoff token does not match the lane session token hash.";
        readonly commonCauses: readonly ["The handoff token was mistyped or copied from a different lane."];
        readonly remediation: readonly ["Confirm the handoff token with the lane owner, or wait for TTL expiry / use --confirm for same-handle recovery."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane adopt <lane-id> --actor <actor> --handoff-token <token> --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane.ts";
    }, {
        readonly code: "ATM_LANE_SESSION_ADOPTABLE";
        readonly category: "lane-session";
        readonly shortDescription: "Other usable lane sessions exist for the actor and may be exported or adopted.";
        readonly commonCauses: readonly ["The same actor minted more than one active lane.", "A previous lane was left open but remains within TTL."];
        readonly remediation: readonly ["Continue with the current lane when the duplicate is expected.", "Export one of the listed ATM_LANE_SESSION_ID values when resuming that lane.", "Run node atm.mjs lane sweep --json to inspect stale lane cleanup candidates."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane status --json", "node atm.mjs lane adopt <lane-id> --actor <actor> --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane-session/resolve.ts";
    }, {
        readonly code: "ATM_LANE_SESSION_ADOPTED";
        readonly category: "lane-session";
        readonly shortDescription: "A lane session was successfully adopted and lifecycle records were rebound.";
        readonly commonCauses: readonly ["An operator or agent adopted an expired, handoff, confirmed, or token-authorized lane."];
        readonly remediation: readonly ["Export the reported ATM_LANE_SESSION_ID and continue work on the adopted lane.", "Inspect reboundTaskIds and preservedLeaseIds to confirm claim lease continuity."];
        readonly retryable: false;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane adopt <lane-id> --actor <actor> --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane.ts";
    }, {
        readonly code: "ATM_LANE_SESSION_HEARTBEAT_CLOSED";
        readonly category: "lane-session";
        readonly shortDescription: "A closed lane session cannot accept a heartbeat.";
        readonly commonCauses: readonly ["The lane was already released or expired.", "A stale ATM_LANE_SESSION_ID points at a closed runtime lane."];
        readonly remediation: readonly ["Run node atm.mjs lane status --actor <actor> --json to mint or resolve a usable lane.", "Do not manually edit .atm/runtime/lane-sessions; use lane status, adopt, or sweep."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane heartbeat <lane-id> --actor <actor> --json", "node atm.mjs lane status --actor <actor> --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane.ts";
    }, {
        readonly code: "ATM_LANE_SESSION_HEARTBEAT_EXPIRED";
        readonly category: "lane-session";
        readonly shortDescription: "A TTL-expired lane session cannot be revived by heartbeat.";
        readonly commonCauses: readonly ["The lane exceeded its TTL before the heartbeat command ran.", "The operator attempted to reuse an old lane instead of minting or adopting a fresh one."];
        readonly remediation: readonly ["Run node atm.mjs lane status --actor <actor> --json to mint a fresh lane.", "Run node atm.mjs lane sweep --write --json only when explicit cleanup evidence is desired."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane status --actor <actor> --json", "node atm.mjs lane sweep --write --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane.ts";
    }, {
        readonly code: "ATM_LANE_SESSION_HEARTBEAT_RECORDED";
        readonly category: "lane-session";
        readonly shortDescription: "A lane session heartbeat was recorded and the lane TTL was extended.";
        readonly commonCauses: readonly ["An agent or tool intentionally refreshed a live lane session."];
        readonly remediation: readonly ["No remediation is required; inspect evidence.eventPath for the heartbeat event when auditing."];
        readonly retryable: false;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane heartbeat <lane-id> --actor <actor> --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane.ts";
    }, {
        readonly code: "ATM_LANE_SESSION_HEARTBEAT_TARGET_REQUIRED";
        readonly category: "lane-session";
        readonly shortDescription: "Heartbeat requires an explicit lane id or ATM_LANE_SESSION_ID.";
        readonly commonCauses: readonly ["The command was run as lane heartbeat without a positional lane id.", "ATM_LANE_SESSION_ID was not exported in the environment."];
        readonly remediation: readonly ["Pass node atm.mjs lane heartbeat <lane-id> --json.", "Run node atm.mjs lane status --json first and export the reported ATM_LANE_SESSION_ID."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane status --json", "node atm.mjs lane heartbeat <lane-id> --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane.ts";
    }, {
        readonly code: "ATM_LANE_SESSION_MINTED";
        readonly category: "lane-session";
        readonly shortDescription: "A new lane session was lazily minted for the current actor.";
        readonly commonCauses: readonly ["No lane id was provided and ATM_LANE_SESSION_ID was unset.", "The requested lane was missing, closed, or expired."];
        readonly remediation: readonly ["Export the reported ATM_LANE_SESSION_ID when subsequent commands should stay on the same lane.", "Use node atm.mjs lane heartbeat <lane-id> --json to refresh long-running lanes."];
        readonly retryable: false;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane status --actor <actor> --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane-session/resolve.ts";
    }, {
        readonly code: "ATM_LANE_SESSION_NOT_ADOPTABLE";
        readonly category: "lane-session";
        readonly shortDescription: "The requested lane session is closed and cannot be adopted.";
        readonly commonCauses: readonly ["The lane status is released or expired.", "A stale handoff command referenced an old lane id."];
        readonly remediation: readonly ["Run node atm.mjs lane status --actor <actor> --json to mint or resolve a current lane.", "Use lane sweep only for command-backed cleanup of expired lanes."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane adopt <lane-id> --actor <actor> --json", "node atm.mjs lane status --actor <actor> --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane.ts";
    }, {
        readonly code: "ATM_LANE_SESSION_NOT_FOUND";
        readonly category: "lane-session";
        readonly shortDescription: "The requested lane session id does not exist in the runtime lane store.";
        readonly commonCauses: readonly ["ATM_LANE_SESSION_ID points to a lane from another repository or cleaned runtime.", "The lane id was mistyped."];
        readonly remediation: readonly ["Run node atm.mjs lane status --actor <actor> --json to resolve or mint a usable lane.", "Check the reported exportHint before retrying adopt or heartbeat."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane status --json", "node atm.mjs lane adopt <lane-id> --actor <actor> --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane.ts";
    }, {
        readonly code: "ATM_LANE_SESSION_NOT_STALE";
        readonly category: "lane-session";
        readonly shortDescription: "The requested lane is still within TTL and cannot be adopted without confirmation or a handoff token.";
        readonly commonCauses: readonly ["lane adopt targeted an active lane that has not expired.", "A second shell attempted to take over a live lane without --confirm or a handoff token."];
        readonly remediation: readonly ["Wait for TTL expiry, or rerun with --confirm for same-handle recovery.", "Provide --handoff-token when adopting a live handoff-authorized lane."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane adopt <lane-id> --actor <actor> --confirm --json", "node atm.mjs lane adopt <lane-id> --actor <actor> --handoff-token <token> --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane.ts";
    }, {
        readonly code: "ATM_LANE_SESSION_STALE_ENV";
        readonly category: "lane-session";
        readonly shortDescription: "The requested lane environment id is missing, closed, or expired, so ATM minted a new lane.";
        readonly commonCauses: readonly ["ATM_LANE_SESSION_ID was copied from an old shell.", "The referenced lane expired before the next command."];
        readonly remediation: readonly ["Export the new lane id from the command output.", "Run node atm.mjs lane sweep --json to inspect stale lane candidates."];
        readonly retryable: false;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane status --json", "node atm.mjs lane sweep --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane-session/resolve.ts";
    }, {
        readonly code: "ATM_LANE_SESSION_STATUS";
        readonly category: "lane-session";
        readonly shortDescription: "Lane status resolved the current lane session envelope for the caller.";
        readonly commonCauses: readonly ["An operator inspected the active lane with lane status."];
        readonly remediation: readonly ["Export the reported ATM_LANE_SESSION_ID when subsequent commands should stay on the same lane."];
        readonly retryable: false;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane status --json", "node atm.mjs lane status --actor <actor> --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane.ts";
    }, {
        readonly code: "ATM_LANE_SESSION_SWEEP_APPLIED";
        readonly category: "lane-session";
        readonly shortDescription: "Lane sweep expired sweepable TTL-expired lane sessions and wrote sweep events.";
        readonly commonCauses: readonly ["The operator ran lane sweep with --write after reviewing stale lane candidates."];
        readonly remediation: readonly ["No remediation is required; inspect evidence.sweep and eventPaths for the cleanup record."];
        readonly retryable: false;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane sweep --write --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane.ts";
    }, {
        readonly code: "ATM_LANE_SESSION_SWEEP_REPORTED";
        readonly category: "lane-session";
        readonly shortDescription: "Lane sweep reported stale lane candidates without mutating runtime state.";
        readonly commonCauses: readonly ["The operator ran lane sweep without --write.", "An agent collected lane cleanup evidence before deciding whether to expire stale lanes."];
        readonly remediation: readonly ["If the report is acceptable, rerun with --write to expire sweepable lanes.", "Leave the lanes untouched when another actor may still own the session."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs lane sweep --json", "node atm.mjs lane sweep --write --json"];
        readonly sourceOwner: "packages/cli/src/commands/lane.ts";
    }, {
        readonly code: "ATM_BROKER_RUNNER_SYNC_RELEASED";
        readonly category: "team-broker";
        readonly shortDescription: "Runner-sync steward queue head was released after receipt-backed build/publication evidence.";
        readonly commonCauses: readonly ["A queue-head runner-sync build completed and produced a receipt reference or digest."];
        readonly remediation: readonly ["No remediation is required; inspect evidence.release.next for the next steward work item, if any."];
        readonly retryable: false;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker runner-sync status --json"];
        readonly sourceOwner: "packages/cli/src/commands/broker.ts";
    }, {
        readonly code: "ATM_BROKER_STATE_DIVERGENCE";
        readonly category: "team-broker";
        readonly shortDescription: "Broker replay or census observed divergent shared-surface state that must be inspected before more writes continue.";
        readonly commonCauses: readonly ["A replay scenario reconstructed a different ticket, queue, freeze, or admission state than the live broker registry.", "A shared-surface projection was generated from stale broker inputs.", "Concurrent steward or broker writes landed without a matching receipt or replayable transition."];
        readonly remediation: readonly ["Run node atm.mjs broker status --json to inspect the live shared-surface registry.", "Run the task-provided replay or census validator to identify the divergent state class.", "Do not continue shared writes until the divergent broker state has been reconciled or waived by the owning governance task."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker status --json", "node --strip-types tests/cli/atm-3-divergence-census.test.ts"];
        readonly statusCommand: "node atm.mjs broker status --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "broker", "status", "--json"];
            readonly shell: false;
        }];
        readonly sourceOwner: "packages/core/src/broker/replay";
    }, {
        readonly code: "ATM_EVIDENCE_SEAL_REQUIRED";
        readonly category: "evidence";
        readonly shortDescription: "A governed operation requires sealed command-backed evidence before the task can checkpoint, close, or publish.";
        readonly commonCauses: readonly ["A validator was described in prose but no fresh evidence record was added.", "A task attempted checkpoint or closeout without a command, artifact digest, or exit-code backed seal.", "A planning or target source digest changed after the evidence was recorded."];
        readonly remediation: readonly ["Run the task's focused validator and preserve stdout/stderr digests.", "Add evidence with node atm.mjs evidence add --task <task-id> --actor <actor> --kind test --freshness fresh --summary \"<summary>\" --command \"<command>\" --exit-code 0 --json.", "Retry the checkpoint or closeout only after the evidence verify command passes."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs evidence add --task <task-id> --actor <actor> --kind test --freshness fresh --summary \"<summary>\" --command \"<command>\" --exit-code 0 --json", "node atm.mjs evidence verify --task <task-id> --json"];
        readonly statusCommand: "node atm.mjs evidence verify --task <task-id> --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "evidence", "verify", "--task", "<task-id>", "--json"];
            readonly shell: false;
        }];
        readonly sourceOwner: "packages/cli/src/commands/evidence.ts";
    }, {
        readonly code: "ATM_BROKER_TICKET_STALE_GENERATION";
        readonly category: "team-broker";
        readonly shortDescription: "A broker ticket was based on an older generation than the current shared-surface registry.";
        readonly commonCauses: readonly ["The shared-surface queue, freeze, or admission registry changed after the ticket was minted.", "A worker retried a stale broker ticket after another steward completed or requeued the same surface.", "A cached projection attempted to apply against a newer broker generation."];
        readonly remediation: readonly ["Run node atm.mjs broker status --json and compare the current generation with the ticket generation.", "Discard the stale ticket and rerun the admission or arbitration command that produced it.", "If the stale ticket represents completed work, reconcile it through the owning task evidence instead of applying it."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker status --json", "node atm.mjs next --prompt \"<current goal>\" --json"];
        readonly statusCommand: "node atm.mjs broker status --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "broker", "status", "--json"];
            readonly shell: false;
        }];
        readonly sourceOwner: "packages/core/src/broker/ticket-authority";
    }, {
        readonly code: "ATM_BROKER_AUTHORIZATION_DIMENSION_MISMATCH";
        readonly category: "team-broker";
        readonly shortDescription: "Broker authorization was requested for a different resource dimension than the ticket actually grants.";
        readonly commonCauses: readonly ["A task-id scoped approval was used for a file, branch, projection, or shared-surface write.", "A broker ticket grants one resource dimension while the attempted operation mutates another.", "Legacy broker-conflict resolution evidence omitted requested and granted resource dimensions."];
        readonly remediation: readonly ["Run node atm.mjs broker status --json to inspect current broker tickets and ownership.", "Re-arbitrate with the requested resource dimension and granted resource dimension recorded in the recovery evidence.", "Do not replace resource-dimension checks with task-id allowlists."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker status --json", "node atm.mjs next --prompt \"<current goal>\" --json"];
        readonly statusCommand: "node atm.mjs broker status --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "broker", "status", "--json"];
            readonly shell: false;
        }];
        readonly sourceOwner: "packages/core/src/broker/ticket-authority";
    }, {
        readonly code: "ATM_BROKER_STEWARD_RECEIPT_REQUIRED";
        readonly category: "team-broker";
        readonly shortDescription: "A multi-claim shared mutation reached a side-effect boundary without a steward composition/apply receipt.";
        readonly trigger: "The shared-write provenance policy observes active write-claim cardinality of two or more for a file at stage, apply, or commit time, but no consumed steward receipt binds that file's staged/commit-tree blob digest.";
        readonly commonCauses: readonly ["A shared file was edited and staged directly instead of routed through broker compose and steward delivery.", "The committing actor owns one of the active claims but treated single-claim ownership as sufficient proof for a shared file.", "A neutral-steward lane was active but never produced or consumed a receipt for the file."];
        readonly remediation: readonly ["Run node atm.mjs broker status --json to inspect active write-claim cardinality and existing proposals for the file.", "Route the change through node atm.mjs broker compose --proposal-file <proposal> --json to build a composed candidate.", "Obtain a steward apply receipt with node atm.mjs broker steward apply --merge-plan-file <plan> --proposal-file <proposal> --scope-file <path> --evidence-out <receipt> --json before staging or committing the file."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker status --json", "node atm.mjs broker compose --proposal-file <proposal> --json", "node atm.mjs broker steward apply --merge-plan-file <plan> --proposal-file <proposal> --scope-file <path> --evidence-out <receipt> --json"];
        readonly statusCommand: "node atm.mjs broker status --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "broker", "status", "--json"];
            readonly shell: false;
        }];
        readonly requiredEvidence: readonly ["A consumed steward composition/apply receipt whose output digest equals the staged or commit-tree blob digest for the shared file.", "canonicalWriteCount: 1 proven for the composed candidate.", "Attribution for every member claim owning the shared file."];
        readonly registryOwner: "TASK-ERR-0004";
        readonly sourceOwner: "packages/core/src/broker/shared-write-provenance-policy.ts";
    }, {
        readonly code: "ATM_BROKER_STEWARD_RECEIPT_INVALID";
        readonly category: "team-broker";
        readonly shortDescription: "A steward receipt for a shared mutation is malformed, unsupported, stale, already consumed, mismatched, or does not prove canonicalWriteCount: 1.";
        readonly trigger: "The shared-write provenance policy finds a steward receipt for the shared file but it fails schema validation, references an unsupported version, references a base/HEAD other than the current one, mismatches proposal/task/actor/member attribution, mismatches the file's before/after digest or exact staged/commit-tree blob digest, was already consumed, or does not prove canonicalWriteCount: 1.";
        readonly commonCauses: readonly ["The receipt was generated against a prior base or HEAD and never refreshed after the branch moved.", "A receipt was replayed after its output was already consumed by an earlier commit.", "The receipt's attribution, digest, or version fields were hand-edited or copied from an unrelated composition."];
        readonly remediation: readonly ["Run node atm.mjs broker status --json to inspect the current base/HEAD and existing proposal/receipt state.", "Rebuild the composition with node atm.mjs broker compose --proposal-file <proposal> --json against the current base/HEAD.", "Obtain a fresh steward apply receipt with node atm.mjs broker steward apply --merge-plan-file <plan> --proposal-file <proposal> --scope-file <path> --evidence-out <receipt> --json; do not reuse or hand-edit the prior receipt."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker status --json", "node atm.mjs broker compose --proposal-file <proposal> --json", "node atm.mjs broker steward apply --merge-plan-file <plan> --proposal-file <proposal> --scope-file <path> --evidence-out <receipt> --json"];
        readonly statusCommand: "node atm.mjs broker status --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "broker", "status", "--json"];
            readonly shell: false;
        }];
        readonly requiredEvidence: readonly ["A rebuilt, unconsumed steward receipt bound to the current base/HEAD, composition-plan digest, and serializability-proof digest.", "Exact file before/after digest and staged/commit-tree blob digest parity with the receipt.", "canonicalWriteCount: 1 proven for the rebuilt composed candidate."];
        readonly registryOwner: "TASK-ERR-0004";
        readonly sourceOwner: "packages/core/src/broker/shared-write-provenance-policy.ts";
    }, {
        readonly code: "ATM_BROKER_COMPOSE_SEMANTIC_VALIDATION_FAILED";
        readonly category: "team-broker";
        readonly shortDescription: "An exact composed candidate executed required semantic validators and at least one command-backed result failed.";
        readonly trigger: "A materialized compose candidate ran one or more required sealed validators and received a failing command-backed exit result before any canonical write.";
        readonly commonCauses: readonly ["Two otherwise serializable proposals compose into a candidate that breaks a sealed static check or targeted behavior test.", "A required validator was executed against the exact candidate and returned a non-zero exit code.", "A caller attempted to treat serializability proof as a substitute for semantic validation."];
        readonly remediation: readonly ["Repair or recompute the conflicting proposals against the current base/HEAD.", "Rematerialize the exact composed candidate and rerun the same sealed validator set with node atm.mjs broker post-compose-semantic-validation --candidate-file <path> --json.", "Do not authorize a canonical write, skip the failing validator, or substitute a healthy boolean for the failed command-backed result."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker status --json", "node atm.mjs broker compose --proposal-file <proposal> --json", "node atm.mjs broker post-compose-semantic-validation --candidate-file <path> --json"];
        readonly statusCommand: "node atm.mjs broker status --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "broker", "post-compose-semantic-validation", "--candidate-file", "<path>", "--json"];
            readonly shell: false;
        }];
        readonly requiredEvidence: readonly ["Exact composed candidate digest bound to the current base/HEAD.", "Command-backed validator receipts for the sealed validator set, including the failing exit result.", "Proof that zero canonical writes occurred after the failed validation."];
        readonly registryOwner: "TASK-ERR-0006";
        readonly sourceOwner: "packages/core/src/broker/post-compose-semantic-validation-policy.ts";
    }, {
        readonly code: "ATM_BROKER_COMPOSE_SEMANTIC_VALIDATION_UNAVAILABLE";
        readonly category: "team-broker";
        readonly shortDescription: "A required language or project validator could not be resolved, executed, or proven with a command-backed result.";
        readonly trigger: "A required sealed validator for a materialized compose candidate is missing, unresolved, unexecuted, malformed, or lacks a command-backed result before any canonical write.";
        readonly commonCauses: readonly ["The declared language/project validator binary or adapter is missing from the environment.", "A validator receipt is digest-only, label-only, or otherwise not command-backed.", "A required validator was skipped or marked healthy without an executable argv/cwd/exit receipt."];
        readonly remediation: readonly ["Restore or resolve the declared language/project validator named by the sealed selection source.", "Rematerialize the exact composed candidate and rerun semantic validation with node atm.mjs broker post-compose-semantic-validation --candidate-file <path> --json.", "Do not skip the unavailable validator, invent a healthy boolean, or authorize a canonical write while validation remains unavailable."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker status --json", "node atm.mjs broker compose --proposal-file <proposal> --json", "node atm.mjs broker post-compose-semantic-validation --candidate-file <path> --json"];
        readonly statusCommand: "node atm.mjs broker status --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "broker", "post-compose-semantic-validation", "--candidate-file", "<path>", "--json"];
            readonly shell: false;
        }];
        readonly requiredEvidence: readonly ["Exact composed candidate digest bound to the current base/HEAD.", "Resolved validator identity plus command-backed executable/argv/cwd/exit receipts for every required sealed validator.", "Proof that zero canonical writes occurred while validation was unavailable."];
        readonly registryOwner: "TASK-ERR-0006";
        readonly sourceOwner: "packages/core/src/broker/post-compose-semantic-validation-policy.ts";
    }, {
        readonly code: "ATM_SCOPE_AMENDMENT_REQUIRED";
        readonly category: "task-ledger";
        readonly shortDescription: "A task needs an explicit governed scope amendment before touching linked files outside its current contract.";
        readonly commonCauses: readonly ["A validator or import graph revealed a cross-file dependency not listed in the task scope.", "A generated projection or registry update requires a sibling source file to stay consistent.", "A mechanical split card omitted a coupled file that must be reviewed before first delivery."];
        readonly remediation: readonly ["Run node atm.mjs tasks status --task <task-id> --json to inspect the current scope.", "Review the linked files, then run node atm.mjs tasks scope add --task <task-id> --add <paths> --actor <actor> --reason \"<why linked scope is required>\" --json.", "Retry the claim, validator, checkpoint, or commit after the amended scope is recorded."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks status --task <task-id> --json", "node atm.mjs tasks scope add --task <task-id> --add <paths> --actor <actor> --reason \"<why linked scope is required>\" --json"];
        readonly statusCommand: "node atm.mjs tasks status --task <task-id> --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "tasks", "status", "--task", "<task-id>", "--json"];
            readonly shell: false;
        }];
        readonly sourceOwner: "packages/cli/src/commands/tasks";
    }, {
        readonly code: "ATM_BROKER_REARBITRATION_REQUIRED";
        readonly category: "team-broker";
        readonly shortDescription: "Broker admission evidence is stale, incomplete, or dimension-mismatched and must be re-arbitrated before write continuation.";
        readonly commonCauses: readonly ["A broker conflict or ticket was resolved against an older task, actor, generation, or file set.", "The requested operation now touches a different shared surface than the original arbitration covered.", "A terminal ticket or conflict artifact lacks the canonical decision metadata required for continuation."];
        readonly remediation: readonly ["Run node atm.mjs broker status --json to inspect the current shared-surface state.", "Rerun the admission or broker conflict resolution command for the current task, actor, and resource dimension.", "Proceed only after the new broker ticket or conflict-resolution artifact matches the attempted write."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker status --json", "node atm.mjs team status --compact --json"];
        readonly statusCommand: "node atm.mjs broker status --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "broker", "status", "--json"];
            readonly shell: false;
        }];
        readonly sourceOwner: "packages/core/src/broker/ticket-authority";
    }, {
        readonly code: "ATM_RUNNER_SYNC_ORPHAN";
        readonly category: "runner-mode";
        readonly shortDescription: "Runner-sync state references a build, reservation, receipt, or release artifact that no active steward owns.";
        readonly commonCauses: readonly ["A runner-sync reservation expired or was interrupted after writing partial runtime state.", "A build receipt or release artifact was deleted, ignored, or never committed with its reservation.", "A steward queue entry was superseded without reconciling the older runner-sync record."];
        readonly remediation: readonly ["Read runnerMode.sourceDrift in the failing command output and inspect node atm.mjs broker status --json.", "If the source is stale and you own release surfaces, run ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build.", "If ownership is unclear, reconcile the orphan through the broker steward or task evidence before retrying writes."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker status --json", "ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build"];
        readonly statusCommand: "node atm.mjs broker status --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "broker", "status", "--json"];
            readonly shell: false;
        }];
        readonly sourceOwner: "packages/cli/src/commands/runner-mode";
    }, {
        readonly code: "ATM_PLANNING_ROOT_AMBIGUOUS";
        readonly category: "planning";
        readonly shortDescription: "More than one plausible sibling planning root exists and no explicit or canonical root resolves the selection.";
        readonly trigger: "Two or more sibling repository directories share a planning-root prefix, no canonical base directory of that prefix exists, and the caller supplied no explicit planning root.";
        readonly commonCauses: readonly ["Recovery, rescue, or experiment worktrees were created beside the canonical planning repository and were never removed.", "A planning repository was copied or renamed so several prefixed siblings now expose docs/ai_atomic_framework.", "A command that needs a planning root was run without --planning-root while several candidates were present."];
        readonly remediation: readonly ["Re-run the command with an explicit planning root, for example --planning-root <absolute-planning-root>.", "Inspect every candidate reported in the error diagnostics before changing anything on disk; all ambiguous roots are preserved.", "Removing or consolidating the extra sibling roots is owner-approved cleanup and is never performed automatically by ATM."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly requiredEvidence: readonly ["The candidate planning roots and their source availability as reported by the emitter."];
        readonly relatedCommands: readonly ["node atm.mjs next --json", "node atm.mjs doctor --json"];
        readonly registryOwner: "TASK-ERR-0007";
        readonly sourceOwner: "packages/cli/src/commands/next/planning-root-preference.ts";
    }, {
        readonly code: "ATM_PROTECTED_GOVERNANCE_STATE_DESTRUCTIVE_WRITE";
        readonly category: "protected-governance-state";
        readonly shortDescription: "A write would destructively change protected governance state instead of applying an allowed lifecycle or reconcile update.";
        readonly commonCauses: readonly ["A command attempted to delete, truncate, overwrite, or reset protected ledger, evidence, registry, runtime, or task-event state.", "A cleanup path treated generated governance state as disposable without an owner-authorized reconcile command.", "A broad write matched protected governance paths beyond the current task's allowed lifecycle side effects."];
        readonly remediation: readonly ["Run node atm.mjs taskflow diagnose --task <task-id> --json to inspect the protected-state blocker.", "Use the command-designated reconcile or lifecycle command instead of deleting protected governance state directly.", "Request human approval only when the diagnostic classifies the operation as an emergency destructive repair."];
        readonly retryable: false;
        readonly requiresHumanApproval: true;
        readonly relatedCommands: readonly ["node atm.mjs taskflow diagnose --task <task-id> --json", "node atm.mjs doctor --json"];
        readonly statusCommand: "node atm.mjs taskflow diagnose --task <task-id> --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "taskflow", "diagnose", "--task", "<task-id>", "--json"];
            readonly shell: false;
        }];
        readonly sourceOwner: "packages/cli/src/commands/git-governance/protected-governance-state.ts";
    }, {
        readonly code: "ATM_GIT_COMMIT_FAILED";
        readonly category: "git-governance";
        readonly shortDescription: "The governed git commit wrapper failed while preparing or finalizing a commit.";
        readonly commonCauses: readonly ["A nested git hook or commit admission gate failed after the wrapper started the commit attempt.", "The branch commit queue, scope policy, line-budget policy, or protected-state policy rejected the candidate.", "The underlying git command failed and ATM recorded a commit-attempt status file."];
        readonly remediation: readonly ["Inspect the top-level JSON details for nestedErrorCode, attemptPath, affected files, and nextSafeAction.", "Run node atm.mjs git commit-status --actor <actor> --task <task-id> --json to inspect the latest attempt and branch queue state.", "Do not retry the same command blindly when the nested error says the candidate must be reduced, split, or revalidated."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs git commit-status --actor <actor> --task <task-id> --json", "node atm.mjs git commit --actor <actor> --task <task-id> --message \"<message>\" --json"];
        readonly statusCommand: "node atm.mjs git commit-status --actor <actor> --task <task-id> --json";
        readonly sourceOwner: "packages/cli/src/commands/git-governance/implementation.ts";
    }, {
        readonly code: "ATM_TOUCHED_PHYSICAL_LINE_BUDGET_BLOCKED";
        readonly category: "git-governance";
        readonly shortDescription: "The staged commit candidate or explicit touched-file candidate exceeds the configured physical line budget.";
        readonly commonCauses: readonly ["A formatter or bulk rewrite made the submitted candidate too large for safe review.", "The staged diff itself exceeds the hard physical line budget.", "No staged diff was available, so ATM fell back to the explicit touched file set."];
        readonly remediation: readonly ["Inspect the returned hardViolations and topFile fields to identify the candidate that exceeds the budget.", "Reduce the staged candidate, split the work, or rebuild a minimal semantic patch before retrying.", "Unrelated unstaged dirty files should be handled by dirty-WIP gates and must not be used to inflate this candidate budget."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node --strip-types scripts/validate-physical-line-budget.ts --json --touched <paths>", "node atm.mjs git commit-status --actor <actor> --task <task-id> --json"];
        readonly statusCommand: "node atm.mjs git commit-status --actor <actor> --task <task-id> --json";
        readonly sourceOwner: "packages/cli/src/commands/git-governance/commit-scope-policy.ts";
    }, {
        readonly code: "ATM_GIT_COMMIT_BRANCH_QUEUE_BUSY";
        readonly category: "git-governance";
        readonly shortDescription: "Another governed commit is currently finalizing the same branch.";
        readonly commonCauses: readonly ["A concurrent captain or worker is inside the serialized branch commit queue.", "A stale branch queue lock exists after an interrupted commit attempt."];
        readonly remediation: readonly ["Run node atm.mjs git commit-status --actor <actor> --json to inspect the branchCommitQueueStatus owner and age.", "If the owner is alive, wait for it to finish and retry the same governed commit command.", "If the owner is stale or dead, inspect the lock path and current HEAD before cleaning it through the governed recovery lane."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs git commit-status --actor <actor> --json"];
        readonly sourceOwner: "packages/cli/src/commands/git-governance.ts";
    }, {
        readonly code: "ATM_GIT_COMMIT_BROKER_CONFLICT_OVERRIDE_REQUIRED";
        readonly category: "team-broker";
        readonly shortDescription: "A Team Broker ownership conflict blocks commit bypass until a recorded conflict-resolution artifact and approval exist.";
        readonly commonCauses: readonly ["A commit would bypass an active Team Broker cross-task mutation block.", "A --no-verify or broker override path was attempted without broker-conflict resolution evidence."];
        readonly remediation: readonly ["Resolve the ownership conflict through a paper-style broker conflict-resolution artifact.", "Obtain the required backend.brokerConflictOverride approval only when a human has approved the override.", "Retry the governed commit with --broker-conflict-resolution and the approved lease."];
        readonly retryable: true;
        readonly requiresHumanApproval: true;
        readonly relatedCommands: readonly ["node atm.mjs emergency approve --permission backend.brokerConflictOverride --actor <actor> --allowed-flag --broker-conflict-override --json", "node atm.mjs git commit --actor <actor> --message \"<message>\" --broker-conflict-resolution <artifact> --json"];
        readonly sourceOwner: "packages/cli/src/commands/git-governance.ts";
    }, {
        readonly code: "ATM_GIT_COMMIT_STDIN_PATHSPEC_ADD_ACTIVE";
        readonly category: "git-governance";
        readonly shortDescription: "A git add helper using stdin pathspecs is active and can make a governed commit appear hung.";
        readonly commonCauses: readonly ["A GUI/editor staging helper launched git add --pathspec-from-file=- and left stdin open.", "A previous scripted staging command is still waiting for input instead of receiving a finite path list.", "The operator retried commit while a helper process was still active."];
        readonly remediation: readonly ["Run node atm.mjs git commit-status --actor <actor> --json and inspect stdinPathspecGitAddProcesses.", "Wait briefly for the listed helper to finish, or terminate only the listed stuck git add process after confirming it is the stdin pathspec helper.", "Manual staging with git add -- <paths> is normal and safe when the path list is finite and reviewed.", "For governed scoped delivery, prefer node atm.mjs git commit --auto-stage; ATM auto-stage uses explicit git add -- <paths> and does not use stdin pathspec staging."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs git commit-status --actor <actor> --json", "git add -- <paths>", "node atm.mjs git commit --actor <actor> --message \"<message>\" --json"];
        readonly sourceOwner: "packages/cli/src/commands/git-governance.ts";
    }, {
        readonly code: "ATM_GIT_COMMIT_STDIN_PATHSPEC_ADD_CLEAR";
        readonly category: "git-governance";
        readonly shortDescription: "No active stdin pathspec git add helper is currently visible to ATM commit-status.";
        readonly commonCauses: readonly ["The commit-status diagnostic found no git add --pathspec-from-file=- process.", "Any previous UI/helper staging process has exited."];
        readonly remediation: readonly ["Proceed with explicit staging or the governed ATM auto-stage lane.", "If the UI still appears stuck, inspect the branch commit queue and recent commit attempt status before retrying."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs git commit-status --actor <actor> --json", "node atm.mjs git commit --actor <actor> --message \"<summary>\" --auto-stage --json"];
        readonly sourceOwner: "packages/cli/src/commands/git-governance.ts";
    }, {
        readonly code: "ATM_NEXT_TASK_SCOPE_NOT_FOUND";
        readonly category: "routing";
        readonly shortDescription: "ATM could not match the prompt to an imported task card or ledger task.";
        readonly commonCauses: readonly ["The task exists only in the planning repository and has not been imported.", "The prompt mentions a task family or hint that does not match a target-repo ledger record."];
        readonly remediation: readonly ["If authoring a new task, create or update the planning card first.", "Dry-run import the planning card with node atm.mjs tasks import --from <card> --dry-run --json.", "When the dry run is clean, import with --write and commit the ledger import bundle before claiming implementation."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks import --from <card> --dry-run --json", "node atm.mjs tasks import --from <card> --write --json", "node atm.mjs next --claim --actor <actor> --prompt <task-id> --json"];
        readonly sourceOwner: "packages/cli/src/commands/next.ts";
    }, {
        readonly code: "ATM_TASKS_IMPORT_DRIFT";
        readonly category: "task-ledger";
        readonly shortDescription: "Task import found an existing task ledger record with a different planning source hash.";
        readonly commonCauses: readonly ["A planning card was amended after the target ledger was imported.", "The operator retried import without --force for an open or planned task ledger refresh."];
        readonly remediation: readonly ["Verify that the planning card path and planning authority are correct.", "For open or planned task ledger refreshes, rerun node atm.mjs tasks import --from <card> --force --write --json.", "Do not use --force to overwrite closed target-authority history or a task with an active claim."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks import --from <card> --dry-run --json", "node atm.mjs tasks import --from <card> --force --write --json"];
        readonly sourceOwner: "packages/cli/src/commands/tasks/import-orchestrator.ts";
    }, {
        readonly code: "ATM_RUNNER_STALE_LEDGER_WRITE_ALLOWED";
        readonly category: "runner-mode";
        readonly shortDescription: "A stale frozen runner warning was downgraded because the command writes only task ledger import records.";
        readonly commonCauses: readonly ["The frozen runner is older than source files, but the current command is limited to .atm/history task import writes.", "Another lane owns runner-sync or release artifacts while a planning card still needs target ledger ingestion."];
        readonly remediation: readonly ["Continue the ledger import; no human emergency lease is required for clean Tier 1 ledger ingestion.", "Run runner-sync separately before code, build, release, or validation work that depends on frozen runner freshness."];
        readonly retryable: false;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks import --from <card> --write --json", "ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build"];
        readonly sourceOwner: "packages/cli/src/commands/tasks/import-orchestrator.ts";
    }, {
        readonly code: "ATM_EMERGENCY_LANE_APPROVAL_REQUIRED";
        readonly category: "emergency";
        readonly shortDescription: "A protected backend flag requires a human-approved emergency lease.";
        readonly commonCauses: readonly ["The command would overwrite closed target-authority history.", "The command would overwrite a same-task active claim or unreadable task claim state.", "A protected backend override flag was used for a non-ledger mutation surface."];
        readonly remediation: readonly ["For open or planned task import drift, retry tasks import --force after confirming the source planning authority; this should not require emergency approval.", "For active claims, use handoff, release, or repair-claim before importing.", "For closed target-authority history overwrites, obtain explicit human approval only when a governed repair or migration requires it."];
        readonly retryable: true;
        readonly requiresHumanApproval: true;
        readonly relatedCommands: readonly ["node atm.mjs tasks status --task <task-id> --json", "node atm.mjs tasks import --from <card> --force --write --json", "node atm.mjs emergency approve --permission backend.tasks.import.write --actor <actor> --allowed-flag --force --json"];
        readonly sourceOwner: "packages/cli/src/commands/emergency/gate.ts";
    }, {
        readonly code: "ATM_RUNNER_STALE_WRITE_REFUSED";
        readonly category: "runner-mode";
        readonly shortDescription: "ATM refused a frozen-runner write because the stable runner is older than source changes.";
        readonly commonCauses: readonly ["Source files changed after release/atm-onefile/atm.mjs was generated.", "A write command such as task import, claim, close, or commit tried to use node atm.mjs while runnerMode.sourceDrift.syncRequired is true.", "Another active captain owns the release/generated or release mirror surface, so rebuilding immediately would risk absorbing foreign work."];
        readonly remediation: readonly ["If no other captain owns release surfaces, run ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build and retry the frozen node atm.mjs write command.", "If another captain owns release/generated or release mirrors, enqueue broker runner-sync work for the sealed source SHA and wait for the steward release receipt.", "For read-only source-first validation only, use node atm.dev.mjs; do not use source-first writes to bypass frozen-runner governance."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build", "node atm.mjs next --json", "node atm.mjs broker runner-sync enqueue --task <task-id> --actor <actor> --sealed-source-sha <sha> --surface release/atm-onefile/atm.mjs --json"];
        readonly sourceOwner: "packages/cli/src/commands/framework-development/closure-packet-schema.ts";
    }, {
        readonly code: "ATM_RUNNER_SYNC_REQUIRED";
        readonly category: "runner-mode";
        readonly shortDescription: "The frozen ATM runner is older than source changes and must be rebuilt before frozen-runner validation is trusted.";
        readonly commonCauses: readonly ["Source files changed after release/atm-onefile/atm.mjs was generated.", "An agent validated with node atm.dev.mjs but did not refresh the frozen runner used by node atm.mjs."];
        readonly remediation: readonly ["Run ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build from the framework repository.", "Rerun the same node atm.mjs command after the build and confirm runnerMode.sourceDrift.syncRequired is false."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build", "node atm.mjs next --json"];
        readonly sourceOwner: "packages/cli/src/commands/runner-mode";
    }, {
        readonly category: "team-broker";
        readonly commonCauses: readonly ["A runner-sync steward release was attempted with an invalid queue state or missing publication receipt.", "A captain tried to release a runner-sync build that is not the current queue head or is not waiting on that steward work id."];
        readonly remediation: readonly ["Run node atm.mjs broker runner-sync status --task <task-id> --json to inspect stewardWorkId, queuePosition, waitingTasks, and suggestedNextAction.", "Only the queue-head steward work may be released after one build has produced a receipt reference or digest.", "Retry release with node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref <path> --json, or wait for the current owner to release first."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker runner-sync status --task <task-id> --json", "node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref <path> --json"];
        readonly sourceOwner: "packages/core/src/broker/runner-sync-steward-queue.ts";
        readonly code: "ATM_RUNNER_SYNC_STEWARD_RELEASE_FAILED";
        readonly shortDescription: "Runner-sync steward release failed before ATM could classify a more specific release error.";
    }, {
        readonly category: "team-broker";
        readonly commonCauses: readonly ["A runner-sync steward release was attempted with an invalid queue state or missing publication receipt.", "A captain tried to release a runner-sync build that is not the current queue head or is not waiting on that steward work id."];
        readonly remediation: readonly ["Run node atm.mjs broker runner-sync status --task <task-id> --json to inspect stewardWorkId, queuePosition, waitingTasks, and suggestedNextAction.", "Only the queue-head steward work may be released after one build has produced a receipt reference or digest.", "Retry release with node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref <path> --json, or wait for the current owner to release first."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker runner-sync status --task <task-id> --json", "node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref <path> --json"];
        readonly sourceOwner: "packages/core/src/broker/runner-sync-steward-queue.ts";
        readonly code: "ATM_RUNNER_SYNC_STEWARD_RELEASE_INVALID";
        readonly shortDescription: "Runner-sync steward release was invoked without a task id or steward work id.";
    }, {
        readonly category: "team-broker";
        readonly commonCauses: readonly ["A runner-sync steward release was attempted with an invalid queue state or missing publication receipt.", "A captain tried to release a runner-sync build that is not the current queue head or is not waiting on that steward work id."];
        readonly remediation: readonly ["Run node atm.mjs broker runner-sync status --task <task-id> --json to inspect stewardWorkId, queuePosition, waitingTasks, and suggestedNextAction.", "Only the queue-head steward work may be released after one build has produced a receipt reference or digest.", "Retry release with node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref <path> --json, or wait for the current owner to release first."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker runner-sync status --task <task-id> --json", "node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref <path> --json"];
        readonly sourceOwner: "packages/core/src/broker/runner-sync-steward-queue.ts";
        readonly code: "ATM_RUNNER_SYNC_STEWARD_RELEASE_NOT_FOUND";
        readonly shortDescription: "The requested runner-sync steward work id is not present in the steward queue.";
    }, {
        readonly category: "team-broker";
        readonly commonCauses: readonly ["A runner-sync steward release was attempted with an invalid queue state or missing publication receipt.", "A captain tried to release a runner-sync build that is not the current queue head or is not waiting on that steward work id."];
        readonly remediation: readonly ["Run node atm.mjs broker runner-sync status --task <task-id> --json to inspect stewardWorkId, queuePosition, waitingTasks, and suggestedNextAction.", "Only the queue-head steward work may be released after one build has produced a receipt reference or digest.", "Retry release with node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref <path> --json, or wait for the current owner to release first."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker runner-sync status --task <task-id> --json", "node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref <path> --json"];
        readonly sourceOwner: "packages/core/src/broker/runner-sync-steward-queue.ts";
        readonly code: "ATM_RUNNER_SYNC_STEWARD_RELEASE_NOT_QUEUE_HEAD";
        readonly shortDescription: "The requested runner-sync steward work is waiting behind another sealed source and cannot be released yet.";
    }, {
        readonly category: "team-broker";
        readonly commonCauses: readonly ["A runner-sync steward release was attempted with an invalid queue state or missing publication receipt.", "A captain tried to release a runner-sync build that is not the current queue head or is not waiting on that steward work id."];
        readonly remediation: readonly ["Run node atm.mjs broker runner-sync status --task <task-id> --json to inspect stewardWorkId, queuePosition, waitingTasks, and suggestedNextAction.", "Only the queue-head steward work may be released after one build has produced a receipt reference or digest.", "Retry release with node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref <path> --json, or wait for the current owner to release first."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker runner-sync status --task <task-id> --json", "node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref <path> --json"];
        readonly sourceOwner: "packages/core/src/broker/runner-sync-steward-queue.ts";
        readonly code: "ATM_RUNNER_SYNC_STEWARD_RELEASE_OWNER_MISMATCH";
        readonly shortDescription: "The releasing task is not one of the tasks waiting on the requested runner-sync steward work id.";
    }, {
        readonly category: "team-broker";
        readonly commonCauses: readonly ["A runner-sync steward release was attempted with an invalid queue state or missing publication receipt.", "A captain tried to release a runner-sync build that is not the current queue head or is not waiting on that steward work id."];
        readonly remediation: readonly ["Run node atm.mjs broker runner-sync status --task <task-id> --json to inspect stewardWorkId, queuePosition, waitingTasks, and suggestedNextAction.", "Only the queue-head steward work may be released after one build has produced a receipt reference or digest.", "Retry release with node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref <path> --json, or wait for the current owner to release first."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker runner-sync status --task <task-id> --json", "node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref <path> --json"];
        readonly sourceOwner: "packages/core/src/broker/runner-sync-steward-queue.ts";
        readonly code: "ATM_RUNNER_SYNC_STEWARD_RELEASE_RECEIPT_REQUIRED";
        readonly shortDescription: "Runner-sync steward release requires a build/publication receipt reference or digest before the queue head can be cleared.";
    }, {
        readonly category: "team-broker";
        readonly commonCauses: readonly ["The referenced runner-sync receipt is missing, outside the repository, malformed, or does not match the queued steward work.", "The receipt was generated for a different task, actor, sealed source SHA, steward work id, or surface set."];
        readonly remediation: readonly ["Run node atm.mjs broker runner-sync status --task <task-id> --json and compare the queue head against the receipt fields.", "Regenerate the receipt by rerunning the governed sealed runner build as the queue-head owner.", "Retry release with node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref .atm/history/evidence/<task-id>.runner-sync-receipt.json --json."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker runner-sync status --task <task-id> --json", "node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref <path> --json"];
        readonly sourceOwner: "packages/cli/src/commands/broker/steward-queues.ts";
        readonly code: "ATM_RUNNER_SYNC_STEWARD_RELEASE_RECEIPT_INVALID";
        readonly shortDescription: "Runner-sync steward release receipt does not prove the queued build publication.";
    }, {
        readonly category: "team-broker";
        readonly commonCauses: readonly ["The --receipt-digest argument does not match the bytes of the referenced receipt file.", "The receipt file changed after another command computed or copied its digest."];
        readonly remediation: readonly ["Recompute the digest from the current receipt file or omit --receipt-digest when local file validation is enough.", "Regenerate the receipt by rerunning the governed sealed runner build if the file content is stale."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker runner-sync release --task <task-id> --steward-work-id <id> --receipt-ref <path> --receipt-digest <sha256:digest> --json"];
        readonly sourceOwner: "packages/cli/src/commands/broker/steward-queues.ts";
        readonly code: "ATM_RUNNER_SYNC_STEWARD_RELEASE_RECEIPT_DIGEST_MISMATCH";
        readonly shortDescription: "Runner-sync steward release receipt digest does not match the referenced receipt file.";
    }, {
        readonly code: "ATM_TASKS_AUDIT_WARNINGS";
        readonly category: "task-ledger";
        readonly shortDescription: "Task audit passed but found active warnings that should be reviewed before claiming a clean ledger.";
        readonly commonCauses: readonly ["Planning-only done records have not been imported as target-repo closure evidence.", "Static evidence exists without command-backed execution metadata."];
        readonly remediation: readonly ["Read activeFindings in the tasks audit JSON output.", "Do not treat advisory output as a blocker unless the active task depends on the warned evidence.", "Open a repair or import follow-up when the warning is in the current delivery path."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks audit --json"];
        readonly sourceOwner: "packages/cli/src/commands/tasks";
    }, {
        readonly code: "ATM_TEAM_TASK_REQUIRED";
        readonly category: "team-agents";
        readonly shortDescription: "A Team command that needs a task binding was invoked without --task <id>.";
        readonly commonCauses: readonly ["The operator ran team plan, start, validate, patrol, or another task-scoped Team command without --task.", "A copied Team command omitted the task id while retrying from a previous diagnostic."];
        readonly remediation: readonly ["Rerun the command with --task <task-id> and the same actor/recipe options.", "Use node atm.mjs next --prompt \"<current goal>\" --json when unsure which task should own the Team command.", "Do not infer a task from dirty files; bind the Team command to the current ATM task ledger entry."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs team plan --task <task-id> --recipe <recipe-id> --json", "node atm.mjs team start --task <task-id> --actor <actor> --recipe <recipe-id> --json", "node atm.mjs next --prompt \"<current goal>\" --json"];
        readonly sourceOwner: "packages/cli/src/commands/team-legacy.ts";
    }, {
        readonly code: "ATM_TASKS_REALIGN_DIGEST_MISMATCH";
        readonly category: "task-ledger";
        readonly shortDescription: "Closed-ledger planning source realign refused because contentDigest changed.";
        readonly commonCauses: readonly ["Planning card content changed after closure", "Map points at the wrong replacement card"];
        readonly remediation: readonly ["Confirm the move is content-preserving", "Do not use tasks import --force to rewrite closed history", "Fix the map or restore the original card body"];
        readonly retryable: false;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks realign-plan-source --map <file> --dry-run --json"];
        readonly sourceOwner: "packages/cli/src/commands/tasks/realign-plan-source.ts";
    }, {
        readonly code: "ATM_TASKS_REALIGN_PROTECTED_FIELD_MUTATION";
        readonly category: "task-ledger";
        readonly shortDescription: "Realign attempted to mutate a protected closure/lifecycle field.";
        readonly commonCauses: readonly ["Implementation bug writing outside the source block"];
        readonly remediation: readonly ["Keep status/closedAt/closurePacket/owner/claim/taskDirectionLock bit-for-bit unchanged"];
        readonly retryable: false;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks realign-plan-source --map <file> --dry-run --json"];
        readonly sourceOwner: "packages/cli/src/commands/tasks/realign-plan-source.ts";
    }, {
        readonly code: "ATM_GIT_RECORD_COMMIT_PAYLOAD_DROPPED";
        readonly category: "git-governance";
        readonly shortDescription: "git record-commit created a commit that omitted explicitly staged record files.";
        readonly commonCauses: readonly ["Concurrent index reset by another captain", "Shared index contamination between stage and commit"];
        readonly remediation: readonly ["Treat the commit as failed governance delivery", "Re-stage missing record files", "Prefer temporary-index commit paths for metadata repairs"];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs git record-commit --actor <id> --message \"...\" --json"];
        readonly sourceOwner: "packages/cli/src/commands/git-governance/record-commit-payload-assertion.ts";
    }, {
        readonly code: "ATM_ATOMIC_WRITE_RETRY_EXHAUSTED";
        readonly category: "runtime-write";
        readonly shortDescription: "An atomic write helper exhausted its bounded retry budget before it could safely persist state.";
        readonly commonCauses: readonly ["Concurrent writers repeatedly changed the same runtime or evidence file.", "A filesystem rename or replace operation kept failing after retry.", "The operator retried a shared side effect without reconciling the current file digest."];
        readonly remediation: readonly ["Run node atm.mjs broker status --json to inspect the current shared-write owner.", "Run node atm.mjs taskflow diagnose --task <task-id> --json before retrying the write.", "Retry only after the status command shows the owning lane or recovery action."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker status --json", "node atm.mjs taskflow diagnose --task <task-id> --json"];
        readonly sourceOwner: "packages/cli/src/commands/broker/persistence.ts";
    }, {
        readonly code: "ATM_ORPHAN_CLAIM_ADOPTABLE";
        readonly category: "claim-admission";
        readonly shortDescription: "A task has orphaned claim state that can be adopted or repaired through the governed claim flow.";
        readonly commonCauses: readonly ["A previous actor session expired or disappeared before release.", "The task ledger still records claim ownership but no live lane can continue it.", "A takeover was attempted without first diagnosing claim ownership."];
        readonly remediation: readonly ["Run node atm.mjs tasks repair-claim --task <task-id> --actor <actor-id> --json to inspect the adoptable claim.", "Run node atm.mjs tasks status --task <task-id> --json after repair or adoption.", "Do not hand-edit .atm/history/tasks/<task-id>.json."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks repair-claim --task <task-id> --actor <actor-id> --json", "node atm.mjs tasks status --task <task-id> --json"];
        readonly sourceOwner: "packages/cli/src/commands/next/claim-orchestration.ts";
    }, {
        readonly code: "ATM_RUNNER_RECEIPT_MISSING";
        readonly category: "runner-mode";
        readonly shortDescription: "A runner-sync or frozen-runner validation step expected a receipt but could not find one.";
        readonly commonCauses: readonly ["The build completed outside the runner-sync receipt writer.", "A cache-hit path skipped receipt creation.", "A later close or release gate could not prove which runner artifacts were synced."];
        readonly remediation: readonly ["Run ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build from the framework repository.", "Run node atm.mjs broker runner-sync status --json when runner-sync broker state exists.", "Rerun the frozen node atm.mjs command that required the receipt."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build", "node atm.mjs broker runner-sync status --json"];
        readonly sourceOwner: "packages/cli/src/commands/next/runner-mode.ts";
    }, {
        readonly code: "ATM_RUNNER_SYNC_STALE_SHA";
        readonly category: "runner-mode";
        readonly shortDescription: "Runner-sync observed a stale source or artifact SHA and must reseal before frozen-runner validation can be trusted.";
        readonly commonCauses: readonly ["HEAD moved after the runner-sync plan was prepared.", "Release artifacts were generated from a different source tree.", "A runner-sync retry reused an old reservation or receipt."];
        readonly remediation: readonly ["Run git status --short --branch and confirm the intended source state.", "Run ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build to reseal frozen artifacts.", "Rerun node atm.mjs next --prompt \"<current goal>\" --json after the build."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["git status --short --branch", "ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build", "node atm.mjs next --prompt \"<current goal>\" --json"];
        readonly sourceOwner: "packages/cli/src/commands/next/runner-mode.ts";
    }, {
        readonly code: "ATM_RUNNER_SYNC_SEAL_REVALIDATION_REQUIRED";
        readonly category: "runner-mode";
        readonly shortDescription: "A runner-affecting delta broke sealed-input continuity, so the affected output closure must be revalidated before a coalesced runner-sync publication can be trusted.";
        readonly commonCauses: readonly ["HEAD advanced with a change under a runner input segment (packages, scripts, templates, schemas, or release) after the session was sealed.", "The selected runner version no longer matches the current sealed source or aggregate input tree hash.", "A publication was attempted against an input graph with no valid owner for a changed path."];
        readonly remediation: readonly ["Run node atm.mjs broker runner-sync status --json and inspect the affected closure segments.", "Reseal only the affected closure, or rerun ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build when a full refresh is required.", "Re-select the runner version against the current sealed source before retrying publication."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker runner-sync status --json"];
        readonly sourceOwner: "packages/core/src/broker/runner-version-contract.ts";
    }, {
        readonly code: "ATM_RUNNER_SYNC_STEWARD_LEASE_EXPIRED";
        readonly category: "runner-mode";
        readonly shortDescription: "The durable runner-sync build lease expired mid-build; the steward must resume the coalesced session rather than drop its members.";
        readonly commonCauses: readonly ["A steward build ran past its build-lease TTL without a heartbeat renewal.", "The steward process paused, was throttled, or crashed while holding the queue-head lease.", "A renewal was attempted after the lease window had already elapsed."];
        readonly remediation: readonly ["Run node atm.mjs broker runner-sync status --json to confirm the queue-head session and its members.", "Resume the sealed build for the same coalesced group instead of starting a new single-task build.", "Preserve the group manifest member attribution when re-acquiring the lease."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker runner-sync status --json"];
        readonly sourceOwner: "packages/core/src/broker/runner-version-contract.ts";
    }, {
        readonly code: "ATM_RUNNER_SYNC_RESUME_REQUIRED";
        readonly category: "runner-mode";
        readonly shortDescription: "A crashed or interrupted runner-sync session must be reconciled and deterministically resumed with member attribution preserved before publication.";
        readonly commonCauses: readonly ["A steward build was interrupted after start but before the receipt was published.", "A reconcile found the session in building state with an expired lease.", "A retry was attempted without first reconciling the durable session state."];
        readonly remediation: readonly ["Run node atm.mjs broker runner-sync status --json and reconcile the durable session state.", "Resume the build for the recorded coalesced members rather than re-enqueuing individually.", "Only finalize publication once every member has an attributable child receipt."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker runner-sync status --json"];
        readonly sourceOwner: "packages/core/src/broker/runner-version-contract.ts";
    }, {
        readonly code: "ATM_RUNNER_SYNC_COALESCED_ATTRIBUTION_MISSING";
        readonly category: "runner-mode";
        readonly shortDescription: "A coalesced runner-sync publication was attempted without a child receipt for every group member; the release is refused to prevent a single-task receipt from dropping the group.";
        readonly commonCauses: readonly ["The build produced a single head-owner receipt instead of one child receipt per coalesced member.", "A member task was present in the group manifest but absent from the published child receipts.", "A legacy single-task release path consumed only the queue-head owner id."];
        readonly remediation: readonly ["Run node atm.mjs broker runner-sync status --json and compare group manifest members to published child receipts.", "Regenerate one attributable child receipt per member before finalizing publication.", "Do not release the queue head until member attribution is complete."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker runner-sync status --json"];
        readonly sourceOwner: "packages/core/src/broker/runner-version-contract.ts";
    }, {
        readonly code: "ATM_SIDE_EFFECT_RECONCILE_REQUIRED";
        readonly category: "shared-delivery";
        readonly shortDescription: "A shared side effect may have partially completed and must be reconciled before retry or close.";
        readonly commonCauses: readonly ["A commit, closeback, generated write, push, or runner-sync phase crashed after starting.", "The receipt exists but the expected file, commit, or queue transition does not match.", "A retry would duplicate a side effect without checking the idempotency key."];
        readonly remediation: readonly ["Run node atm.mjs taskflow diagnose --task <task-id> --json to inspect the side-effect state.", "Run node atm.mjs broker status --json before retrying shared publication.", "Retry only the command returned by the diagnose or broker status output."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs taskflow diagnose --task <task-id> --json", "node atm.mjs broker status --json"];
        readonly sourceOwner: "packages/cli/src/commands/broker/batch-execute-actions.ts";
    }, {
        readonly code: "ATM_TASK_ID_NORMALIZATION_MISMATCH";
        readonly category: "task-ledger";
        readonly shortDescription: "A command normalized or emitted a task id differently from the canonical target-ledger id.";
        readonly commonCauses: readonly ["A generated recovery command used a prompt fragment instead of the canonical task id.", "A planning card id and target ledger id differ by prefix, suffix width, or case.", "A command mixed source-card path inference with target-ledger lookup."];
        readonly remediation: readonly ["Run node atm.mjs tasks status --task <canonical-task-id> --json.", "Rerun node atm.mjs next --prompt \"<canonical-task-id> <goal>\" --json.", "Use the canonical task id in claim, close, and recovery commands."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks status --task <canonical-task-id> --json", "node atm.mjs next --prompt \"<canonical-task-id> <goal>\" --json"];
        readonly sourceOwner: "packages/cli/src/commands/tasks/canonical-task-id-boundary.ts";
    }, {
        readonly code: "ATM_TASK_IMPORT_REFERENCE_ONLY_ID_FRAGMENT";
        readonly category: "task-import";
        readonly shortDescription: "Task import ignored a task-like id fragment because it was not a canonical task declaration.";
        readonly commonCauses: readonly ["A task id appears inside a fenced code block or prose example.", "A heading contains an incomplete or overlong numeric suffix.", "The plan contains a range or placeholder instead of a concrete task card heading."];
        readonly remediation: readonly ["Run node atm.mjs tasks import --from <planning-card-or-plan> --dry-run --json and inspect diagnostics[].sourceLine.", "Move examples into fenced code blocks or add a real canonical task heading with a 4-5 digit suffix.", "Retry import with --write only after dry-run diagnostics identify the intended declaration."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks import --from <planning-card-or-plan> --dry-run --json", "node atm.mjs tasks import --from <planning-card-or-plan> --write --json"];
        readonly sourceOwner: "packages/cli/src/commands/tasks/plan-import-boundary.ts";
    }, {
        readonly code: "ATM_TASKS_PLAN_EMPTY";
        readonly category: "task-import";
        readonly shortDescription: "Task import found no importable task declarations in the planning markdown.";
        readonly commonCauses: readonly ["The file is a handoff, report, or reference document rather than a task card or task plan.", "Only fenced examples, prose references, or non-canonical id fragments were present.", "The requested --from path points to the wrong planning document."];
        readonly remediation: readonly ["Run node atm.mjs tasks import --from <planning-card-or-plan> --dry-run --json and inspect diagnostics[].sourceLine.", "Run node atm.mjs next --prompt \"<specific task id or imported task card>\" --json to route the intended work.", "Use a concrete task card path when importing a single task."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks import --from <planning-card-or-plan> --dry-run --json", "node atm.mjs next --prompt \"<specific task id or imported task card>\" --json"];
        readonly sourceOwner: "packages/cli/src/commands/tasks/import-orchestrator.ts";
    }, {
        readonly code: "ATM_TICKET_ADOPT_REQUIRED";
        readonly category: "broker-ticket";
        readonly shortDescription: "A broker ticket or queue item has a lost owner and must be adopted before mutation continues.";
        readonly commonCauses: readonly ["The ticket owner lane expired before publishing or canceling.", "A queued shared-write window reached the head with no live owner.", "A recovery attempt tried to mutate a ticket without explicit adoption."];
        readonly remediation: readonly ["Run node atm.mjs broker status --json to identify the ticket and owner state.", "Run node atm.mjs taskflow diagnose --task <task-id> --json to get the adoption command for the task.", "Continue only after the broker status shows the ticket owner is current."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker status --json", "node atm.mjs taskflow diagnose --task <task-id> --json"];
        readonly sourceOwner: "packages/cli/src/commands/broker/registry-actions.ts";
    }, {
        readonly code: "ATM_TICKET_CANCEL_REQUIRED";
        readonly category: "broker-ticket";
        readonly shortDescription: "A broker ticket cannot continue and must be canceled through the broker recovery surface.";
        readonly commonCauses: readonly ["The ticket references stale base state or invalidated proposal input.", "The queued operation is no longer safe after revalidation.", "An operator attempted to abandon a shared-write ticket by deleting runtime files."];
        readonly remediation: readonly ["Run node atm.mjs broker status --json to inspect the ticket state.", "Run node atm.mjs taskflow diagnose --task <task-id> --json to get the cancel or reconcile command.", "Do not delete .atm/runtime broker files directly."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker status --json", "node atm.mjs taskflow diagnose --task <task-id> --json"];
        readonly sourceOwner: "packages/cli/src/commands/broker/registry-actions.ts";
    }, {
        readonly code: "ATM_TASK_CLOSE_ACCEPTANCE_EVIDENCE_INSUFFICIENT";
        readonly category: "task-ledger";
        readonly shortDescription: "A closure-critical acceptance predicate is missing, unverifiable, below the required realness class, non-discriminating, failed, or inconclusive.";
        readonly trigger: "The acceptance-evidence gate cannot derive a passing closure-critical predicate from available evidence at the required realness and negative-control discrimination levels.";
        readonly commonCauses: readonly ["A required evidence source is unavailable or its derivation failed.", "Evidence realness is below the task's declared minimum.", "A negative control was accepted, rejected without a verifier, or otherwise failed to discriminate the claim.", "The deterministic predicate result remains inconclusive."];
        readonly remediation: readonly ["Read the acceptance-evidence manifest returned by the closure gate and run its named evidence or verification command.", "Preserve a fresh command-backed receipt at the required realness class, then rerun taskflow pre-close.", "Do not replace missing or inconclusive evidence with lifecycle labels, digest-only receipts, or human assertion."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs evidence missing --task <task-id> --actor <actor> --json", "node atm.mjs taskflow pre-close --task <task-id> --actor <actor> --json"];
        readonly statusCommand: "node atm.mjs evidence missing --task <task-id> --actor <actor> --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "evidence", "missing", "--task", "<task-id>", "--actor", "<actor>", "--json"];
            readonly shell: false;
        }];
        readonly requiredEvidence: readonly ["The closure predicate derivation identifies its canonical evidence sources and required realness class.", "All declared negative controls discriminate the claim and retain verifier-backed results.", "The rerun produces a fresh deterministic pass before taskflow pre-close."];
        readonly registryOwner: "TASK-ERR-0005";
        readonly sourceOwner: "packages/cli/src/commands/tasks/close-orchestrator/acceptance-evidence-gate.ts";
    }, {
        readonly code: "ATM_TASK_CLOSE_INDEPENDENT_VERIFIER_REQUIRED";
        readonly category: "task-ledger";
        readonly shortDescription: "A closure-critical claim lacks both an independent verifier receipt and a pre-sealed locked-policy verifier digest.";
        readonly trigger: "The acceptance-evidence gate finds neither a valid separate-actor verifier receipt nor a verifier derived from policy locked before the evidence was observed.";
        readonly commonCauses: readonly ["The producer attempted to verify its own closure-critical claim.", "A separate verifier did not execute the declared verification command.", "The locked-policy digest is missing, stale, or was sealed after evidence observation."];
        readonly remediation: readonly ["Execute the task's declared verifier with a distinct permitted actor, or supply the pre-sealed locked-policy verifier digest.", "Record the verifier identity, command, input digest, output digest, and exit result in command-backed evidence.", "Rerun taskflow pre-close only after the verifier evidence is fresh and bound to the same claim."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs evidence run --task <task-id> --actor <verifier-actor> --command \"<declared-verifier-command>\" --json", "node atm.mjs taskflow pre-close --task <task-id> --actor <actor> --json"];
        readonly statusCommand: "node atm.mjs evidence missing --task <task-id> --actor <actor> --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "evidence", "run", "--task", "<task-id>", "--actor", "<verifier-actor>", "--command", "<declared-verifier-command>", "--json"];
            readonly shell: false;
        }];
        readonly requiredEvidence: readonly ["A separate-actor verifier receipt or a valid pre-sealed locked-policy verifier digest.", "Verifier inputs and outputs bind to the same closure-critical claim digest.", "The verifier command completes successfully before taskflow pre-close."];
        readonly registryOwner: "TASK-ERR-0005";
        readonly sourceOwner: "packages/cli/src/commands/tasks/close-orchestrator/acceptance-evidence-gate.ts";
    }, {
        readonly code: "ATM_TASKFLOW_CROSS_AUTHORITY_CLOSEBACK_PENDING";
        readonly category: "taskflow";
        readonly shortDescription: "Target and planning closeback have not both committed durably, or a sealed closeback CAS moved between prepare and commit.";
        readonly trigger: "The cross-authority closeback saga is prepared or partially committed but cannot prove durable target and planning commits against the sealed roots, HEADs, and source-card CAS values.";
        readonly commonCauses: readonly ["Only the target or planning authority commit completed.", "A repository root, HEAD, or planning source-card digest moved after saga preparation.", "A retry attempted to replay already completed side effects instead of reconciling the durable saga receipt."];
        readonly remediation: readonly ["Run taskflow diagnose for the affected task and inspect the existing cross-authority saga receipt.", "Execute only the returned reconcile action for the incomplete authority; do not replay completed commits or close side effects.", "Retry closeback after both authority commit SHAs and sealed CAS values are durably recorded."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs taskflow diagnose --task <task-id> --json"];
        readonly statusCommand: "node atm.mjs taskflow diagnose --task <task-id> --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "taskflow", "diagnose", "--task", "<task-id>", "--json"];
            readonly shell: false;
        }];
        readonly requiredEvidence: readonly ["A durable saga receipt identifies the prepared target and planning authority roots, HEADs, and source-card CAS values.", "Both authority commit SHAs are recorded or the receipt names exactly one incomplete reconcile step.", "Reconciliation proves completed side effects were not replayed."];
        readonly registryOwner: "TASK-ERR-0005";
        readonly sourceOwner: "packages/cli/src/commands/taskflow/cross-authority-closeback.ts";
    }, {
        readonly code: "ATM_WRITE_SCOPE_AMENDMENT_REQUIRED";
        readonly category: "write-ticket";
        readonly shortDescription: "A requested pre-write file is outside the current task write-ticket scope and must be added through a governed scope amendment before mutation.";
        readonly commonCauses: readonly ["The task card omitted a linked source, test, generated adapter, registry, or protected governance surface.", "An editor pre-write hook checked files before the worker widened the task scope.", "A worker attempted to modify a protected history path outside the governed lifecycle command surface."];
        readonly remediation: readonly ["Inspect the current task scope with node atm.mjs tasks status --task <task-id> --json.", "If the path is legitimately linked, run node atm.mjs tasks scope add --task <task-id> --actor <actor> --add <paths> --reason \"<why linked scope is required>\" --json.", "Retry write-ticket acquire/check after the scope amendment is recorded."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks status --task <task-id> --json", "node atm.mjs tasks scope add --task <task-id> --actor <actor> --add <paths> --reason \"<why linked scope is required>\" --json", "node atm.mjs write-ticket check --task <task-id> --actor <actor> --files <paths> --json"];
        readonly statusCommand: "node atm.mjs write-ticket status --task <task-id> --actor <actor> --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "write-ticket", "status", "--task", "<task-id>", "--actor", "<actor>", "--json"];
            readonly shell: false;
        }];
        readonly sourceOwner: "packages/core/src/broker/write-scope-policy.ts";
    }, {
        readonly code: "ATM_WRITE_SCOPE_UNATTACHED_WIP";
        readonly category: "write-ticket";
        readonly shortDescription: "Out-of-scope dirty WIP already exists and must be attached, preserved, discarded with a receipt, or split before delivery continues.";
        readonly commonCauses: readonly ["An editor or agent lacked a pre-write hook and wrote outside the ticket scope.", "A task claim was released while scoped source changes remained dirty in the shared worktree.", "A protected ledger or source file was modified before ATM could record the scope amendment."];
        readonly remediation: readonly ["Run node atm.mjs write-ticket status --task <task-id> --actor <actor> --json to inspect touched-path classification.", "Choose one governed recovery: scope-amend-and-attach, non-delivery WIP commit, discard receipt, or split-to-new-task.", "Do not commit, close, push, stash, restore, or hand-edit .atm state while unattached WIP remains unresolved."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs write-ticket status --task <task-id> --actor <actor> --json", "node atm.mjs tasks scope add --task <task-id> --actor <actor> --add <paths> --reason \"attach out-of-scope WIP\" --json", "node atm.mjs tasks release --task <task-id> --actor <actor> --wip-commit --reason \"preserve unattached WIP\" --json"];
        readonly statusCommand: "node atm.mjs write-ticket status --task <task-id> --actor <actor> --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "write-ticket", "status", "--task", "<task-id>", "--actor", "<actor>", "--json"];
            readonly shell: false;
        }];
        readonly sourceOwner: "packages/core/src/broker/write-scope-policy.ts";
    }, {
        readonly code: "ATM_WRITE_TICKET_SCOPE_VIOLATION";
        readonly category: "write-ticket";
        readonly shortDescription: "A write-ticket scope problem reached commit, close, push, or an explicit bypass after the amendment or unattached-WIP recovery path was available.";
        readonly commonCauses: readonly ["A worker ignored the amendment-required result and attempted a delivery boundary anyway.", "Unattached dirty WIP remained unresolved during commit, close, or push.", "The write-ticket evidence was bypassed or contradicted by touched-path evidence."];
        readonly remediation: readonly ["Stop delivery and inspect node atm.mjs write-ticket status --task <task-id> --actor <actor> --json.", "Resolve amendment-required or unattached-WIP recovery first, then rerun the delivery gate.", "Escalate to captain arbitration only when no governed recovery command is available."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs write-ticket status --task <task-id> --actor <actor> --json", "node atm.mjs taskflow pre-close --task <task-id> --actor <actor> --json"];
        readonly statusCommand: "node atm.mjs write-ticket status --task <task-id> --actor <actor> --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "write-ticket", "status", "--task", "<task-id>", "--actor", "<actor>", "--json"];
            readonly shell: false;
        }];
        readonly sourceOwner: "packages/core/src/broker/write-scope-policy.ts";
    }, {
        readonly code: "ATM_WRITE_TICKET_MISSING";
        readonly category: "write-ticket";
        readonly shortDescription: "A governed write-ticket check or delivery boundary did not receive ticket authority for the requested task and actor.";
        readonly commonCauses: readonly ["The worker skipped write-ticket acquire before a write/check operation.", "The editor hook did not pass the ticket file to the check command.", "A delivery gate attempted to consume write-ticket evidence that was never produced."];
        readonly remediation: readonly ["Run node atm.mjs write-ticket acquire --task <task-id> --actor <actor> --files <paths> --intent write --json.", "Pass the ticket evidence to the editor pre-write hook or delivery gate.", "Retry write-ticket check before modifying files."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs write-ticket acquire --task <task-id> --actor <actor> --files <paths> --intent write --json", "node atm.mjs write-ticket check --task <task-id> --actor <actor> --ticket <ticket.json> --files <paths> --json"];
        readonly statusCommand: "node atm.mjs write-ticket status --task <task-id> --actor <actor> --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "write-ticket", "status", "--task", "<task-id>", "--actor", "<actor>", "--json"];
            readonly shell: false;
        }];
        readonly sourceOwner: "packages/core/src/broker/write-ticket.ts";
    }, {
        readonly code: "ATM_WRITE_TICKET_STALE";
        readonly category: "write-ticket";
        readonly shortDescription: "The supplied write ticket no longer matches task, actor, lane, scope digest, or expiry requirements.";
        readonly commonCauses: readonly ["The active claim actor or lane changed after the ticket was acquired.", "The ticket expired before the write or delivery boundary ran.", "The ticket was acquired for a different task, actor, or scope digest."];
        readonly remediation: readonly ["Run node atm.mjs tasks status --task <task-id> --json and compare the active claim actor/lane.", "Acquire a fresh write ticket for the current actor, lane, and file set.", "Do not reuse stale ticket evidence across handoff, lane adoption, or scope amendment boundaries."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks status --task <task-id> --json", "node atm.mjs write-ticket acquire --task <task-id> --actor <actor> --files <paths> --intent write --json"];
        readonly statusCommand: "node atm.mjs write-ticket status --task <task-id> --actor <actor> --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "write-ticket", "status", "--task", "<task-id>", "--actor", "<actor>", "--json"];
            readonly shell: false;
        }];
        readonly sourceOwner: "packages/core/src/broker/write-ticket.ts";
    }, {
        readonly code: "ATM_WORK_ADMISSION_RECOVERY_MODE_INVALID";
        readonly category: "work-admission";
        readonly shortDescription: "Task import rejected workAdmission.recoveryMode because it is not auto, enabled, or disabled.";
        readonly commonCauses: readonly ["A planning card used an unsupported recovery mode.", "A hand-authored card used the legacy snake_case field with an invalid value."];
        readonly remediation: readonly ["Set workAdmission.recoveryMode to auto, enabled, or disabled in the planning card.", "Re-run task import dry-run before writing the amended ledger."];
        readonly retryable: false;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks import --from <task-card> --dry-run --json"];
        readonly statusCommand: "node atm.mjs tasks status --task <task-id> --json";
        readonly recoveryManifests: readonly [];
        readonly sourceOwner: "packages/cli/src/commands/tasks/task-work-admission-import.ts";
    }, {
        readonly code: "ATM_WORK_ADMISSION_RECOVERY_REQUIRED";
        readonly category: "work-admission";
        readonly shortDescription: "The requested recovery snapshot operation is unavailable under the claim-sealed recovery policy.";
        readonly commonCauses: readonly ["The task's auto policy resolved recovery to disabled.", "A caller requested a recovery snapshot after the task was explicitly disabled."];
        readonly remediation: readonly ["Use the ticket's deterministic recovery disposition instead of creating an unmanaged backup.", "Amend the task before claim if recovery must be enabled; do not change the policy through prompt text or an environment variable."];
        readonly retryable: false;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks status --task <task-id> --json"];
        readonly statusCommand: "node atm.mjs tasks status --task <task-id> --json";
        readonly recoveryManifests: readonly [];
        readonly sourceOwner: "packages/core/src/broker/work-admission-ticket.ts";
    }, {
        readonly code: "ATM_WORK_ADMISSION_DELIVERY_NOT_AUTHORIZED";
        readonly category: "work-admission";
        readonly shortDescription: "A ticket did not match the current task, actor, lane, claim generation, runner, or lifecycle operation.";
        readonly commonCauses: readonly ["A ticket from a prior claim, handoff, or lane was reused.", "The selected runner or requested operation no longer matches the claim-issued ticket."];
        readonly remediation: readonly ["Renew or re-claim through ATM so the authority can issue a ticket for the current claim generation.", "Do not retrofit a ticket onto native changes; use the ticket recovery disposition and fresh validation."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks renew --task <task-id> --actor <actor> --json"];
        readonly statusCommand: "node atm.mjs tasks status --task <task-id> --json";
        readonly recoveryManifests: readonly [];
        readonly sourceOwner: "packages/core/src/broker/work-admission-ticket.ts";
    }, {
        readonly code: "ATM_WORK_ADMISSION_SNAPSHOT_BUDGET_EXCEEDED";
        readonly category: "work-admission";
        readonly shortDescription: "A bounded task recovery snapshot would exceed its claim-sealed disk budget.";
        readonly commonCauses: readonly ["Dirty or untracked preimages exceed the per-task recovery budget.", "The repository recovery budget is already consumed by live task snapshots."];
        readonly remediation: readonly ["Use the ticket's recovery disposition to split or hand off the work instead of writing another snapshot.", "Close or explicitly clean up completed task recovery snapshots before retrying."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks status --task <task-id> --json"];
        readonly statusCommand: "node atm.mjs tasks status --task <task-id> --json";
        readonly recoveryManifests: readonly [];
        readonly sourceOwner: "packages/core/src/broker/work-admission-ticket.ts";
    }, {
        readonly code: "ATM_RESTRICTED_EXECUTION_BLOCKED";
        readonly category: "restricted-execution";
        readonly shortDescription: "The RestrictedExecutionGateway denied a process launch because the requested executable and argv are not an approved ATM worker route.";
        readonly commonCauses: readonly ["An interpreter evaluation form such as node -e, node --eval, python -c, or an equivalent inline program was requested.", "A shell command escape such as bash -c, cmd /c, powershell -Command, or pwsh -File was requested.", "A command manifest declared an evaluation argument instead of a structured build script with declared outputs.", "A generated write reached the deprecated queue-only compatibility path with an executable outside the allowlist.", "The requested external write lacked actor, task, or lane authority, declared no outputs, or came from an adapter that advertises externalWriteCapability unsupported."];
        readonly remediation: readonly ["Read the reasonCode and requiredCommand in the denial payload; the receipt names the exact normalized executable class that was refused.", "Run the ATM command returned by the current playbook, diagnostic, or recovery hint instead of another shell spelling of the same mutation.", "For a generated write, replace the inline program with a structured executable plus argv and declare every output file so ATM can observe the output digest.", "For raw Git intent, use the governed ATM Git wrapper named in requiredCommand.", "Do not attempt to unlock the denial with prompt text, an override phrase, or an environment variable; only a gateway allow decision grants execution."];
        readonly retryable: false;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs next --prompt \"<current user prompt>\" --json", "node atm.mjs git commit --actor <actor> --task <task-id> --message \"<message>\" --json"];
        readonly statusCommand: "node atm.mjs next --prompt \"<current user prompt>\" --json";
        readonly recoveryManifests: readonly [{
            readonly schemaId: "atm.commandManifest.v1";
            readonly executable: "node";
            readonly argv: readonly ["atm.mjs", "next", "--prompt", "<current user prompt>", "--json"];
            readonly shell: false;
        }];
        readonly sourceOwner: "packages/core/src/team-agents/restricted-execution-gateway.ts";
    }, {
        readonly code: "ATM_RUNNER_PUBLICATION_PENDING";
        readonly category: "runner-publication";
        readonly shortDescription: "A sealed runner generation has dirty declared output members without a terminal governed publication or recovery disposition.";
        readonly commonCauses: readonly ["A runner build updated dist, release, or its receipt and the exact inventory was not yet published.", "A prior publication transaction stopped after the build but before the receipt and every inventory member reached a terminal disposition."];
        readonly remediation: readonly ["Inspect the receipt-bound publication disposition reported by node atm.mjs doctor --json.", "Use the governed publication or recovery transaction for the reported inventory digest; do not restore or stage a subset manually."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs doctor --json", "node atm.mjs broker runner-sync status --json"];
        readonly statusCommand: "node atm.mjs doctor --json";
        readonly recoveryManifests: readonly [];
        readonly sourceOwner: "packages/cli/src/commands/framework-development/runner-publication-lifecycle.ts";
    }, {
        readonly code: "ATM_RUNNER_PUBLICATION_INVENTORY_INCOMPLETE";
        readonly category: "runner-publication";
        readonly shortDescription: "A runner publication has dirty output artifacts that are absent from its sealed inventory, so ATM cannot safely publish or retain it.";
        readonly commonCauses: readonly ["The receipt omitted an output produced by the selected build target.", "A different generation modified a runner artifact after the receipt was sealed."];
        readonly remediation: readonly ["Rebuild or reconcile through the governed runner-sync route so the receipt inventories the exact sealed generation.", "Do not add a doctor-local allowlist or publish the unmatched artifact independently."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs doctor --json", "node atm.mjs broker runner-sync status --json"];
        readonly statusCommand: "node atm.mjs doctor --json";
        readonly recoveryManifests: readonly [];
        readonly sourceOwner: "packages/core/src/broker/runner-build-output-inventory.ts";
    }, {
        readonly code: "ATM_WRITE_TICKET_HISTORICAL_ATTESTATION_REQUIRED";
        readonly category: "write-ticket";
        readonly shortDescription: "A historical critical commit has no normal work-admission trailer and no exact forward attestation.";
        readonly commonCauses: readonly ["A protected range contains a commit created before ticket trailers were recorded.", "The corrective attestation has not yet been committed."];
        readonly remediation: readonly ["Review the immutable commit and its contemporaneous provenance.", "Create one governed forward attestation, commit it, then retry the protected push."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs git attest --commit <sha> --task <task-id> --actor <actor> --lane <lane-id> --provenance-kind emergency --provenance-ref git:<sha> --provenance-digest sha256:<digest> --json"];
        readonly sourceOwner: "packages/core/src/broker/historical-work-admission-attestation.ts";
    }, {
        readonly code: "ATM_HISTORICAL_WORK_ADMISSION_ATTESTATION_INVALID";
        readonly category: "write-ticket";
        readonly shortDescription: "A historical work-admission attestation is malformed, mismatched, conflicting, or targets a non-ancestor commit.";
        readonly commonCauses: readonly ["The commit parent/tree changed from the reviewed record.", "An attestation digest was altered or a second record conflicts."];
        readonly remediation: readonly ["Do not edit historical commits or force-push.", "Remove the invalid forward record through governed recovery and create one exact attestation from the immutable commit metadata."];
        readonly retryable: false;
        readonly requiresHumanApproval: true;
        readonly relatedCommands: readonly ["node atm.mjs git attest --commit <sha> --task <task-id> --actor <actor> --lane <lane-id> --provenance-kind emergency --provenance-ref git:<sha> --provenance-digest sha256:<digest> --json"];
        readonly sourceOwner: "packages/core/src/broker/historical-work-admission-attestation.ts";
    }, {
        readonly code: "ATM_TERMINAL_LIFECYCLE_OWNERSHIP_INCONSISTENT";
        readonly category: "task-ledger";
        readonly shortDescription: "A terminal task does not have both a released claim and released direction lock.";
        readonly commonCauses: readonly ["A close, block, or handoff transition updated only part of the lifecycle projection.", "A stale lock survived a terminal task transition."];
        readonly remediation: readonly ["Run tasks repair-claim or the taskflow diagnostic returned for the task.", "Do not hand-edit runtime locks or treat the task as inactive until the shared predicate accepts it."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks repair-claim --task <task-id> --actor <actor> --json"];
        readonly sourceOwner: "packages/core/src/broker/historical-work-admission-attestation.ts";
    }, {
        readonly code: "ATM_TASKFLOW_PRECLOSE_BLOCKED";
        readonly category: "taskflow";
        readonly shortDescription: "Taskflow pre-close found one or more named readiness blockers.";
        readonly trigger: "A pre-close evaluation cannot establish every condition required before taskflow close may write.";
        readonly commonCauses: readonly ["The task write ticket, evidence, runner, or owned-delivery state is not current.", "A named downstream gate has not produced its required artifact."];
        readonly remediation: readonly ["Inspect each named blocker and execute that blocker's own required command.", "Do not treat a successful pre-close of a different task or a generic renewal as proof that this blocker is resolved."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs taskflow pre-close --task <task-id> --actor <actor> --json"];
        readonly statusCommand: "node atm.mjs taskflow pre-close --task <task-id> --actor <actor> --json";
        readonly registryOwner: "TASK-ERR-0015";
        readonly sourceOwner: "packages/cli/src/commands/taskflow/implementation.ts";
    }, {
        readonly code: "ATM_TASKFLOW_CLOSE_WRITE_NOT_READY";
        readonly category: "taskflow";
        readonly shortDescription: "Taskflow close dry-run found one or more write-readiness blockers.";
        readonly trigger: "A taskflow close dry-run cannot prove that its write path is currently safe and complete.";
        readonly commonCauses: readonly ["A named pre-close blocker remains unresolved.", "The evidence, runner, ticket, or delivery state changed after prior validation."];
        readonly remediation: readonly ["Inspect the named write-readiness blocker and execute only its own registry-derived recovery.", "Rerun taskflow close dry-run after the named condition is resolved."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs taskflow close --task <task-id> --actor <actor> --json"];
        readonly statusCommand: "node atm.mjs taskflow close --task <task-id> --actor <actor> --json";
        readonly registryOwner: "TASK-ERR-0015";
        readonly sourceOwner: "packages/cli/src/commands/taskflow/implementation.ts";
    }, {
        readonly code: "ATM_TASKFLOW_CLOSE_OWNED_DIRTY_PENDING";
        readonly category: "taskflow";
        readonly shortDescription: "Taskflow close found task-owned files that the canonical dirty authority snapshot classifies as blocking.";
        readonly trigger: "The same canonical dirty authority snapshot identifies one or more task-owned files as blocking delivery residue.";
        readonly commonCauses: readonly ["Task-owned delivery bytes have not been committed or reconciled.", "A generated output has no applicable producer receipt or governed delivery route."];
        readonly remediation: readonly ["Inspect the named owned blocking files and use their applicable governed delivery or reconciliation route.", "Advisory files are not blockers and must not be promoted into this code."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs taskflow pre-close --task <task-id> --actor <actor> --json"];
        readonly statusCommand: "node atm.mjs taskflow pre-close --task <task-id> --actor <actor> --json";
        readonly registryOwner: "TASK-ERR-0015";
        readonly sourceOwner: "packages/cli/src/commands/taskflow/implementation.ts";
    }, {
        readonly code: "ATM_TASK_DEPENDENCY_HARD_PROOF_CONTRADICTORY";
        readonly shortDescription: "A dependency edge stated a hard-causal fact and then denied it, so the declaration says two different things about the same edge.";
        readonly commonCauses: readonly ["The edge sets outputValueChangesConsumerResult or resultUndefinedWithoutOutput to false while still declaring relation hard-causal.", "The edge declares an available substitute, which by definition means the dependency is not hard-causal.", "A non-hard relation carries a hardCausalProof block, or the negative control does not block before the producer output exists."];
        readonly remediation: readonly ["Re-declare the edge with the relation its own proof supports; a satisfied substitute or a false fact means the edge is not hard-causal.", "Keep file and atom overlap as overlap relations and resolve them through the Broker or proposal-first at the write boundary, not as a whole-card dependency.", "Re-run node atm.mjs tasks import --from <plan-path> --dry-run --json to confirm the card imports."];
        readonly category: "task-ledger";
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks import --from <plan-path> --dry-run --json", "node atm.mjs tasks status --task <task-id> --json"];
        readonly sourceOwner: "packages/cli/src/commands/tasks/dependency-gate.ts";
        readonly registryOwner: "ATM-GOV-0406";
    }, {
        readonly code: "ATM_TASK_DEPENDENCY_HARD_PROOF_INCOMPLETE";
        readonly shortDescription: "A card declaring hard-causal dependency semantics named a hard-causal edge without proving all six required facts.";
        readonly commonCauses: readonly ["The edge omits producerOutput, consumerOperation, or the negative control command.", "The edge omits outputValueChangesConsumerResult or resultUndefinedWithoutOutput.", "The edge omits substitutesAvailable, so no substitute (stable interface, fixture, proposal-first, late binding, deferred compose) was ruled out."];
        readonly remediation: readonly ["Add the missing hardCausalProof fact named by the diagnostic to the dependency edge on the task card.", "If the edge cannot prove all six facts, declare it as validation, publication, observation, soft-order, file-overlap, or atom-overlap instead; those relations never block a claim.", "Re-run node atm.mjs tasks import --from <plan-path> --dry-run --json to confirm the card imports."];
        readonly category: "task-ledger";
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks import --from <plan-path> --dry-run --json", "node atm.mjs tasks status --task <task-id> --json"];
        readonly sourceOwner: "packages/cli/src/commands/tasks/dependency-gate.ts";
        readonly registryOwner: "ATM-GOV-0406";
    }, {
        readonly code: "ATM_TASK_DEPENDENCY_RELATION_UNKNOWN";
        readonly shortDescription: "A typed dependency edge declared a relation that is not in the canonical dependency relation set.";
        readonly commonCauses: readonly ["The relation value is misspelled or uses an ad-hoc name.", "The card was authored against an older or invented relation vocabulary."];
        readonly remediation: readonly ["Use one of hard-causal, validation, publication, observation, soft-order, file-overlap, atom-overlap.", "Only hard-causal can block a claim, and only when all six hard-causal facts are proven.", "Re-run node atm.mjs tasks import --from <plan-path> --dry-run --json to confirm the card imports."];
        readonly category: "task-ledger";
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks import --from <plan-path> --dry-run --json", "node atm.mjs tasks status --task <task-id> --json"];
        readonly sourceOwner: "packages/cli/src/commands/tasks/dependency-gate.ts";
        readonly registryOwner: "ATM-GOV-0406";
    }, {
        readonly code: "ATM_TASK_DEPENDENCY_UNTYPED_IN_TYPED_CARD";
        readonly shortDescription: "A card that opted into hard-causal dependency semantics still carries a bare task-id dependency with no declared relation.";
        readonly commonCauses: readonly ["A dependency was added as a plain string after the card declared dependencySemantics.", "A card was partially migrated to typed dependencies and one edge was missed."];
        readonly remediation: readonly ["Type the remaining edge with an explicit relation instead of relying on the legacy status gate.", "Alternatively remove dependencySemantics from the card so every edge keeps legacy semantics consistently.", "Re-run node atm.mjs tasks import --from <plan-path> --dry-run --json to confirm the card imports."];
        readonly category: "task-ledger";
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks import --from <plan-path> --dry-run --json", "node atm.mjs tasks status --task <task-id> --json"];
        readonly sourceOwner: "packages/cli/src/commands/tasks/dependency-gate.ts";
        readonly registryOwner: "ATM-GOV-0406";
    }, {
        readonly code: "ATM_CHARTER_UPGRADE_OK";
        readonly category: "charter";
        readonly shortDescription: "charter upgrade planned or applied the bundled AtomicCharter, or found it already current.";
        readonly commonCauses: readonly ["The adopter charter is older than the charter bundled with this ATM release.", "The command ran after an ATM runner upgrade."];
        readonly remediation: readonly ["Review the dry-run delta, then rerun with --write to apply.", "After writing, rerun node atm.mjs integration add <editor-id> --force --json so agent skills carry the new invariants."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs charter upgrade --json", "node atm.mjs charter upgrade --write --json"];
        readonly sourceOwner: "packages/cli/src/commands/charter.ts";
    }, {
        readonly code: "ATM_CHARTER_UPGRADE_CONFLICT";
        readonly category: "charter";
        readonly shortDescription: "charter upgrade refused to change the AtomicCharter; no files were written.";
        readonly commonCauses: readonly [".atm/charter/charter-invariants.json is not parseable JSON.", "The adopter charter version is newer than the charter bundled with this ATM release."];
        readonly remediation: readonly ["Restore the charter files from version control if they were edited by hand, then rerun the upgrade.", "If the adopter charter is newer, upgrade the ATM runner instead of downgrading the charter."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs charter upgrade --json", "node atm.mjs --version"];
        readonly sourceOwner: "packages/plugin-governance-local/src/bootstrap/charter-upgrade.ts";
    }, {
        readonly code: "ATM_DOCTOR_CHARTER_OUTDATED";
        readonly category: "doctor";
        readonly shortDescription: "The AtomicCharter is intact but older than the charter bundled with this ATM release.";
        readonly commonCauses: readonly ["The repository was bootstrapped with an older ATM release and the charter was never upgraded."];
        readonly remediation: readonly ["Run node atm.mjs charter upgrade --json to review the delta, then node atm.mjs charter upgrade --write --json.", "Adopter-added invariants and fields are preserved; newly added invariants start advisory for one release."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs charter upgrade --write --json", "node atm.mjs doctor --json"];
        readonly sourceOwner: "packages/cli/src/commands/doctor/run-doctor.ts";
    }];
    readonly prefixRules: readonly [{
        readonly prefix: "ATM_GIT_";
        readonly category: "git-governance";
        readonly shortDescription: "Git governance, staging, commit, branch queue, or push admission reported a guarded condition.";
        readonly remediation: readonly ["Run node atm.mjs git commit-status --actor <actor> --json when the condition happened during commit or staging.", "Run node atm.mjs git admit --actor <actor> --branch <branch> --remote origin --json before protected push retries.", "Do not bypass hooks or broker conflicts unless an explicit emergency approval names the required backend permission."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs git commit-status --actor <actor> --json", "node atm.mjs git admit --actor <actor> --branch <branch> --remote origin --json"];
        readonly sourceOwner: "packages/cli/src/commands/git-governance.ts";
    }, {
        readonly prefix: "ATM_TASKFLOW_";
        readonly category: "taskflow";
        readonly shortDescription: "Taskflow refused or diagnosed a task open, pre-close, close, delivery, or evidence transition.";
        readonly remediation: readonly ["Run node atm.mjs taskflow pre-close --task <task-id> --actor <actor> --json for close-readiness details.", "Inspect excludedDirtyFiles, missing validators, and commit-bundle diagnostics before retrying close.", "Use taskflow close only after real deliverables and validator evidence exist."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs taskflow pre-close --task <task-id> --actor <actor> --json", "node atm.mjs taskflow close --task <task-id> --actor <actor> --dry-run --json"];
        readonly sourceOwner: "packages/cli/src/commands/taskflow.ts";
    }, {
        readonly prefix: "ATM_TASK_";
        readonly category: "task-ledger";
        readonly shortDescription: "Task ledger, task scope, claim, audit, or lifecycle governance reported a guarded condition.";
        readonly remediation: readonly ["Run node atm.mjs tasks status --task <task-id> --json for the current ledger and claim state.", "Use node atm.mjs next --prompt \"<current goal>\" --json when the correct task route is unclear.", "Do not hand-edit .atm/history task records; use the ATM task lifecycle command named by the diagnostic."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs tasks status --task <task-id> --json", "node atm.mjs next --prompt \"<current goal>\" --json"];
        readonly sourceOwner: "packages/cli/src/commands/tasks";
    }, {
        readonly prefix: "ATM_TEAM_";
        readonly category: "team-agents";
        readonly shortDescription: "Team Agents planning, start, validation, runtime, knowledge, or roster governance reported a guarded condition.";
        readonly remediation: readonly ["Run node atm.mjs team status --compact --json to inspect active Team runs.", "Rerun the relevant team plan or validate command with the same --task and --recipe values.", "Coordinator remains the task lifecycle and git.write owner unless Team start --execute explicitly granted a governed execution lane."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs team status --compact --json", "node atm.mjs team validate --task <task-id> --recipe <recipe-id> --json"];
        readonly sourceOwner: "packages/cli/src/commands/team-legacy.ts";
    }, {
        readonly prefix: "ATM_RUNNER_";
        readonly category: "runner-mode";
        readonly shortDescription: "Frozen-runner freshness, runner-sync, or release publication governance reported a guarded condition.";
        readonly remediation: readonly ["Read runnerMode.sourceDrift in the command output before retrying writes.", "If syncRequired is true and you own release surfaces, run ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build.", "If another actor owns release surfaces, use broker runner-sync enqueue/status and wait for the steward receipt."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build", "node atm.mjs broker runner-sync status --json"];
        readonly sourceOwner: "packages/cli/src/commands/runner-mode";
    }, {
        readonly prefix: "ATM_BROKER_";
        readonly category: "team-broker";
        readonly shortDescription: "Team Broker, shared surface, steward, or conflict admission reported a guarded condition.";
        readonly remediation: readonly ["Run node atm.mjs broker status --json to inspect current shared-surface ownership.", "Do not bypass broker-conflict-blocked results; obtain a conflict-resolution artifact and required approval when the diagnostic asks for one.", "Prefer waiting, steward release, or documented takeover over ad hoc staging or direct runtime edits."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs broker status --json", "node atm.mjs team status --compact --json"];
        readonly sourceOwner: "packages/core/src/broker";
    }, {
        readonly prefix: "ATM_NEXT_";
        readonly category: "routing";
        readonly shortDescription: "Prompt-scoped routing, claim admission, or next-action guidance reported a guarded condition.";
        readonly remediation: readonly ["Rerun node atm.mjs next --prompt \"<current goal>\" --json and read evidence.nextAction before editing.", "If the prompt refers to a planning card, import or identify the target-repo task before claim.", "If active work exists, inspect broker and task status before widening scope."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs next --prompt \"<current goal>\" --json", "node atm.mjs tasks status --json"];
        readonly sourceOwner: "packages/cli/src/commands/next.ts";
    }, {
        readonly prefix: "ATM_GUARD_";
        readonly category: "guard";
        readonly shortDescription: "A local ATM guard found a policy, encoding, framework-development, or protected-state condition.";
        readonly remediation: readonly ["Read the guard report findings and repair only the listed files or state.", "Run the same guard command again after the focused repair.", "Do not bypass guard findings unless a documented emergency approval explicitly allows that protected action."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs doctor --json", "npm run check:encoding:touched"];
        readonly sourceOwner: "packages/cli/src/commands/guard.ts";
    }, {
        readonly prefix: "ATM_VALIDATE_";
        readonly category: "validation";
        readonly shortDescription: "An ATM validation command found a failing invariant, stale projection, missing evidence, or governance mismatch.";
        readonly remediation: readonly ["Read the validator output and rerun the same command after the focused repair.", "If the validator names a generated projection, run the paired --write or generator command first.", "Do not treat validation output as task evidence until the command exits successfully."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["npm run validate:quick", "node atm.mjs doctor --json"];
        readonly sourceOwner: "scripts/validate-*";
    }, {
        readonly prefix: "ATM_CLI_";
        readonly category: "cli-usage";
        readonly shortDescription: "The ATM CLI parser or command dispatcher rejected the command shape.";
        readonly remediation: readonly ["Run node atm.mjs <command> --help for the supported options and examples.", "Retry with explicit --json, --actor, --task, or required positional arguments named by the diagnostic.", "Do not infer missing task or actor identity from dirty files."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs --help", "node atm.mjs <command> --help"];
        readonly sourceOwner: "packages/cli/src/atm.ts";
    }, {
        readonly prefix: "ATM_";
        readonly category: "general";
        readonly shortDescription: "ATM reported a guarded condition that does not yet have a narrower exact entry or prefix rule.";
        readonly remediation: readonly ["Read the command's JSON details and messages before retrying.", "Run npm run generate:error-codes to refresh the source index and locate the owning source context.", "Add an exact registry entry when the code is user-visible or appears in recurring operator reports."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["npm run generate:error-codes", "node atm.mjs doctor --json"];
        readonly sourceOwner: "docs/governance/error-code-registry.json";
    }, {
        readonly prefix: "ATM_RESOURCE_LOCK_";
        readonly category: "resource-lock";
        readonly shortDescription: "The cross-process resource lock reported a busy lock, queue ticket, wait timeout, ownership mismatch, or failed wrapped command.";
        readonly remediation: readonly ["Run node atm.mjs resource-lock status --name <lock> --json to inspect the owner, heartbeat, and queue.", "Use node atm.mjs resource-lock wait --name <lock> --actor <actor> --timeout <seconds> --json to keep a queue position; a busy lock is a ticket, not a failure to fix.", "Release a lock owned by another actor with --force only after the project owner approves; stale locks are taken over automatically when the TTL or dead-owner rule applies."];
        readonly retryable: true;
        readonly requiresHumanApproval: false;
        readonly relatedCommands: readonly ["node atm.mjs resource-lock status --name <lock> --json", "node atm.mjs resource-lock wait --name <lock> --actor <actor> --timeout <seconds> --json"];
        readonly sourceOwner: "packages/cli/src/commands/resource-lock/index.ts";
    }];
};
