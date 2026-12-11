import { adopterRuntimeIgnorePatterns } from '../bootstrap-gitignore.ts';

// INV-ATM-009 delivery rule for `.atm/` paths. A task card may declare a
// durable repository artifact that lives below `.atm/` (for example the
// pinned runner or a tracked task-import report); the close bundle must
// deliver it like any other declared file. Two `.atm/` classes stay out of
// the declared-deliverable channel:
// - governance records, which the close bundle stages through its own
//   task-owned governance or actor-bound registry channel;
// - runtime control state (locks, leases, tickets, lanes, queues, sessions),
//   which is per-machine and must never be committed as a deliverable.
// The control-state table reuses the adopter runtime ignore table so the
// classification stays data-driven, plus coordination stores that some
// repositories still track.
export type AtmRepoPathClass = 'not-atm' | 'governance-record' | 'runtime-control-state' | 'durable-artifact';

const GOVERNANCE_RECORD_PREFIXES: readonly string[] = [
  '.atm/history/tasks/',
  '.atm/history/task-events/',
  '.atm/history/evidence/',
  '.atm/history/session-events/',
  // Actor registry changes join only through the actor-bound registry channel.
  '.atm/catalog/registry/'
];

const RUNTIME_CONTROL_STATE_PREFIXES: readonly string[] = [
  ...adopterRuntimeIgnorePatterns.filter((pattern) => pattern.startsWith('.atm/runtime/')),
  '.atm/runtime/task-direction-locks/',
  '.atm/runtime/task-direction/',
  '.atm/runtime/git-index-leases/',
  '.atm/runtime/steward-commit-locks/',
  '.atm/runtime/git-commit-queue/',
  '.atm/runtime/git-commit-queues/',
  '.atm/runtime/branch-commit-queue/',
  '.atm/runtime/branch-commit-queues/',
  '.atm/runtime/broker-ticket-store.json',
  '.atm/runtime/broker-steward-apply-queue/',
  '.atm/runtime/proposal-lanes/',
  '.atm/runtime/runner-sync-steward-queue.json',
  '.atm/runtime/snapshots/',
  '.atm/runtime/wip-snapshot'
];

function normalizeAtmPath(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

export function classifyAtmRepoPath(value: string): AtmRepoPathClass {
  const normalized = normalizeAtmPath(value);
  if (!normalized.startsWith('.atm/')) return 'not-atm';
  if (GOVERNANCE_RECORD_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return 'governance-record';
  if (RUNTIME_CONTROL_STATE_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return 'runtime-control-state';
  return 'durable-artifact';
}

// True when a declared path or dirty file may travel through the ordinary
// declared-deliverable channel of the close bundle.
export function isTaskflowDeliverableEligiblePath(value: string): boolean {
  const kind = classifyAtmRepoPath(value);
  return kind === 'not-atm' || kind === 'durable-artifact';
}
