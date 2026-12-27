import { CliError } from '../../shared.ts';
import { readActiveTaskDirectionLocks } from '../../task-direction/active-locks.ts';
import { findSiblingActors, findSiblingAgentLockConflicts, readInvokingAgent } from '../../integration-hooks/agent-lock-ownership.ts';
import { pathMatchesTaskScope } from '../commit-scope-policy.ts';

/**
 * The hook cannot see which files a commit carries; the CLI can. Refuse a
 * subagent commit that acts as a sibling's actor or carries a sibling's file.
 */
export function assertNoSiblingAgentCommit(cwd: string, actorId: string, files: readonly string[]): void {
  const identity = readInvokingAgent(cwd, actorId);
  if (!identity.agentId) return;
  const locks = readActiveTaskDirectionLocks(cwd);
  const siblingActors = findSiblingActors(cwd, identity, [actorId], locks);
  const conflict = findSiblingAgentLockConflicts({
    cwd, identity, locks, files,
    covers: (file, allowedFiles) => allowedFiles.some((scope) => pathMatchesTaskScope(file, scope))
  });
  if (siblingActors.length === 0 && conflict.files.length === 0) return;
  throw new CliError('ATM_TOOL_SCOPE_DRIFT_BLOCKED', siblingActors.length > 0
    ? 'This commit acts as an actor that another subagent in this conversation claimed.'
    : `This commit carries files locked by a task another subagent in this conversation claimed: ${conflict.files.join(', ')}`, {
    exitCode: 1,
    details: { agentId: identity.agentId, siblingActors, blockedFiles: conflict.files, lockedByTaskIds: conflict.taskIds }
  });
}
