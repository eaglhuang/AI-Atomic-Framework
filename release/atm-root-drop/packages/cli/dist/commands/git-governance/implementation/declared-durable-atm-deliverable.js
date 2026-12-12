import { classifyAtmRepoPath } from '../../taskflow/atm-deliverable-paths.js';
import { pathMatchesTaskScope } from '../commit-scope-policy.js';
// INV-ATM-009: the `.atm/runtime/` prefix is a blanket commit side-effect rule,
// but a task may declare a durable artifact below it (for example the pinned
// runner). Reuse the shared `.atm/` path classification so only declared,
// non-control-state files escape the side-effect filter.
export function isDeclaredDurableAtmDeliverable(filePath, declaredScope) {
    return classifyAtmRepoPath(filePath) === 'durable-artifact'
        && declaredScope.some((scope) => pathMatchesTaskScope(filePath, scope));
}
