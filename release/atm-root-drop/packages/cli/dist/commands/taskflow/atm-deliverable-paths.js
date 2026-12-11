import { adopterRuntimeIgnorePatterns } from '../bootstrap-gitignore.js';
const GOVERNANCE_RECORD_PREFIXES = [
    '.atm/history/tasks/',
    '.atm/history/task-events/',
    '.atm/history/evidence/',
    '.atm/history/session-events/',
    // Actor registry changes join only through the actor-bound registry channel.
    '.atm/catalog/registry/'
];
const RUNTIME_CONTROL_STATE_PREFIXES = [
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
function normalizeAtmPath(value) {
    return value.replace(/\\/g, '/').replace(/^\.\//, '').trim();
}
export function classifyAtmRepoPath(value) {
    const normalized = normalizeAtmPath(value);
    if (!normalized.startsWith('.atm/'))
        return 'not-atm';
    if (GOVERNANCE_RECORD_PREFIXES.some((prefix) => normalized.startsWith(prefix)))
        return 'governance-record';
    if (RUNTIME_CONTROL_STATE_PREFIXES.some((prefix) => normalized.startsWith(prefix)))
        return 'runtime-control-state';
    return 'durable-artifact';
}
// True when a declared path or dirty file may travel through the ordinary
// declared-deliverable channel of the close bundle.
export function isTaskflowDeliverableEligiblePath(value) {
    const kind = classifyAtmRepoPath(value);
    return kind === 'not-atm' || kind === 'durable-artifact';
}
