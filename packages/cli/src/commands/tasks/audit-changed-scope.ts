import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { readTaskLedgerPolicy } from '../task-ledger.ts';

// Scope resolution for `tasks audit --changed-only`. It over-approximates what one
// session changed, and falls back to the full audit whenever it cannot tell.

export const FULL_AUDIT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type ChangedAuditScope =
  | { readonly kind: 'changed'; readonly files: readonly string[]; readonly sessionStartedAt: string }
  | { readonly kind: 'full'; readonly reason: string };

const editToolNames = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

export function resolveChangedAuditScope(cwd: string, transcriptPath: string | null): ChangedAuditScope {
  const root = path.resolve(cwd);
  const transcript = transcriptPath ?? readHookTranscriptPath();
  if (!transcript) return full('no session transcript was provided (--transcript or Stop hook stdin)');
  const session = readSession(transcript);
  if (!session) return full(`session transcript is unreadable or carries no timestamp: ${transcript}`);

  let changed: string[];
  try {
    if (git(root, ['rev-parse', '--show-prefix']).trim()) return full('the audit root is not the git top level');
    const startHead = git(root, ['rev-parse', '--verify', '-q', `HEAD@{${session.startedAt}}`]).trim();
    changed = [
      // --no-renames keeps one path per record; entries are "XY path".
      ...nulList(git(root, ['status', '--porcelain', '-z', '-uall', '--no-renames'])).map((entry) => entry.slice(3)),
      // Commits made during the session, from any author sharing this worktree.
      ...nulList(git(root, ['diff', '--name-only', '-z', '--no-renames', startHead, 'HEAD'])),
      ...nulList(git(root, ['log', `--since=${session.startedAt}`, '--name-only', '-z', '--format=', '--no-renames', 'HEAD']))
    ];
  } catch (error) {
    return full(`git could not list changed files: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
  }

  const files = new Set<string>();
  for (const entry of [...changed, ...session.editedFiles]) {
    const relative = path.relative(root, path.resolve(root, entry.replace(/^\n+/, ''))).replace(/\\/g, '/');
    if (!relative || relative.startsWith('../') || path.isAbsolute(relative)) continue;
    files.add(relative);
  }

  if (files.has('.atm/config.json')) return full('.atm/config.json changed, so audit rules may differ for every task');
  const directory = [...files].find((file) => isDirectory(path.join(root, file)));
  if (directory) return full(`a nested repository or submodule changed and cannot be listed by file: ${directory}`);

  const policy = readTaskLedgerPolicy(root);
  const taskRoot = policy.taskRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  const eventRoot = policy.eventRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  const touchesTask = [...files].some((file) => file.endsWith('.task.md') || file.startsWith(`${taskRoot}/`));
  if (touchesTask && policy.enabled && policy.mirrorExternalTasks && policy.externalTasks.length > 0) {
    return full('external task mirroring is configured and needs every task to be compared');
  }

  // A changed event or evidence file re-checks the ledger entry it belongs to.
  for (const file of [...files]) {
    const taskId = file.startsWith(`${eventRoot}/`)
      ? file.slice(eventRoot.length + 1).split('/')[0]
      : file.startsWith('.atm/history/evidence/') ? path.posix.basename(file).split('.')[0] : null;
    if (taskId) files.add(`${taskRoot}/${taskId}.json`);
  }

  return { kind: 'changed', files: [...files].map((file) => path.join(root, file)), sessionStartedAt: session.startedAt };
}

export function describeFullAuditAge(lastFullAuditAt: string | null, now = Date.now()) {
  const age = lastFullAuditAt ? now - Date.parse(lastFullAuditAt) : Number.NaN;
  const overdue = !(age <= FULL_AUDIT_MAX_AGE_MS);
  const notice = !overdue ? null : lastFullAuditAt
    ? `FULL AUDIT OVERDUE: the last full tasks audit ran at ${lastFullAuditAt}, more than 24 hours ago. Run "node atm.mjs tasks audit --json".`
    : 'FULL AUDIT OVERDUE: there is no record of a full tasks audit. Run "node atm.mjs tasks audit --json".';
  return { lastFullAuditAt, fullAuditOverdue: overdue, notice };
}

function full(reason: string): ChangedAuditScope {
  return { kind: 'full', reason };
}

function git(root: string, args: readonly string[]): string {
  return execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024
  });
}

function nulList(output: string): string[] {
  return output.split('\0').map((entry) => entry.replace(/^\n+/, '')).filter(Boolean);
}

function isDirectory(filePath: string): boolean {
  try {
    return statSync(filePath).isDirectory();
  } catch {
    return false;
  }
}

function readHookTranscriptPath(): string | null {
  if (process.stdin.isTTY) return null;
  try {
    const parsed = JSON.parse(readFileSync(0, 'utf8')) as { transcript_path?: unknown };
    return typeof parsed.transcript_path === 'string' && parsed.transcript_path ? parsed.transcript_path : null;
  } catch {
    return null;
  }
}

function readSession(transcriptPath: string): { startedAt: string; editedFiles: string[] } | null {
  let text: string;
  try {
    text = readFileSync(transcriptPath, 'utf8');
  } catch {
    return null;
  }
  let startedAt = Number.POSITIVE_INFINITY;
  const editedFiles: string[] = [];
  for (const line of text.split('\n')) {
    let record: { timestamp?: unknown; message?: { content?: unknown } };
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    const at = typeof record?.timestamp === 'string' ? Date.parse(record.timestamp) : Number.NaN;
    if (at < startedAt) startedAt = at;
    const content = record?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type !== 'tool_use' || !editToolNames.has(block.name)) continue;
      const file = block.input?.file_path ?? block.input?.notebook_path;
      if (typeof file === 'string') editedFiles.push(file);
    }
  }
  return Number.isFinite(startedAt) ? { startedAt: new Date(startedAt).toISOString(), editedFiles } : null;
}

/** Adds the changed-only scope, its limits, and the overdue reminder to an audit result. */
export function describeChangedAuditResult<T extends {
  readonly messages: readonly { readonly level: string; readonly code: string; readonly text: string; readonly data?: object }[];
  readonly evidence: object;
}>(result: T, scope: ChangedAuditScope, lastFullAuditAt: string | null) {
  const age = describeFullAuditAge(lastFullAuditAt);
  const fallbackReason = scope.kind === 'full' ? scope.reason : null;
  const prefix = scope.kind === 'full'
    ? `Changed-only audit fell back to the full check: ${scope.reason}.`
    : `Changed-only audit of ${scope.files.length} changed file(s); unchanged tasks were not checked.`;
  const [first, ...rest] = result.messages;
  // Comparing a subset against the full snapshot would report unchecked warnings as resolved.
  const { resolvedWarningCount: _resolved, ...data } = (first.data ?? {}) as Record<string, unknown>;
  const escalate = age.notice !== null && first.level === 'info';
  return {
    ...result,
    messages: [{
      ...first,
      level: escalate ? 'warn' : first.level,
      code: escalate ? 'ATM_TASKS_AUDIT_WARNINGS' : first.code,
      text: [age.notice, prefix, first.text].filter(Boolean).join(' '),
      data: scope.kind === 'full' ? first.data : data
    }, ...rest],
    evidence: {
      ...result.evidence,
      scope: {
        requested: 'changed-only',
        mode: scope.kind,
        fallbackReason,
        changedFileCount: scope.kind === 'changed' ? scope.files.length : null,
        sessionStartedAt: scope.kind === 'changed' ? scope.sessionStartedAt : null,
        lastFullAuditAt: age.lastFullAuditAt,
        fullAuditOverdue: age.fullAuditOverdue
      }
    }
  };
}
