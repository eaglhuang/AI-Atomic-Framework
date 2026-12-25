import { execFile, execFileSync } from 'node:child_process';
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { readTaskLedgerPolicy } from '../task-ledger.ts';

// Scope resolution for `tasks audit --changed-only`. It over-approximates what one
// session changed, and falls back to the full audit whenever it cannot tell.

export const FULL_AUDIT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Longest wait for the Stop hook to close stdin before the full audit runs instead. */
export const HOOK_STDIN_TIMEOUT_MS = 5000;
const HOOK_STDIN_MAX_BYTES = 1024 * 1024;
/** Transcripts are read in chunks of this size, so no transcript is ever loaded whole. */
export const SESSION_READ_CHUNK_BYTES = 8 * 1024 * 1024;

export type ChangedAuditScope =
  | { readonly kind: 'changed'; readonly files: readonly string[]; readonly sessionStartedAt: string }
  | { readonly kind: 'full'; readonly reason: string };

export interface ChangedScopeOptions {
  readonly stdinTimeoutMs?: number;
}

export type TranscriptSession = { readonly startedAt: string; readonly editedFiles: string[] };
export type TranscriptRead = { readonly ok: true; readonly session: TranscriptSession } | { readonly ok: false; readonly reason: string };

const editToolNames = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

export async function resolveChangedAuditScope(cwd: string, transcriptPath: string | null, options: ChangedScopeOptions = {}): Promise<ChangedAuditScope> {
  const root = path.resolve(cwd);
  let transcript = transcriptPath ?? null;
  if (transcript === null) {
    const hook = await readHookTranscriptPath(options.stdinTimeoutMs ?? HOOK_STDIN_TIMEOUT_MS);
    if (hook.error) return full(`Stop hook stdin could not be read: ${hook.error}`);
    transcript = hook.transcriptPath;
  }
  if (!transcript) return full('no session transcript was provided (--transcript or Stop hook stdin)');
  const read = readSessionTranscript(transcript);
  if (!read.ok) return full(read.reason);
  const session = read.session;

  let changed: string[];
  try {
    if (git(root, ['rev-parse', '--show-prefix']).trim()) return full('the audit root is not the git top level');
    const startHead = git(root, ['rev-parse', '--verify', '-q', `HEAD@{${session.startedAt}}`]).trim();
    // The three listings are independent, so they run concurrently. Their output is unchanged.
    const [status, diff, log] = await Promise.all([
      gitAsync(root, ['status', '--porcelain', '-z', '-uall', '--no-renames']),
      // Commits made during the session, from any author sharing this worktree.
      gitAsync(root, ['diff', '--name-only', '-z', '--no-renames', startHead, 'HEAD']),
      gitAsync(root, ['log', `--since=${session.startedAt}`, '--name-only', '-z', '--format=', '--no-renames', 'HEAD'])
    ]);
    changed = [
      // --no-renames keeps one path per record; entries are "XY path".
      ...nulList(status).map((entry) => entry.slice(3)),
      ...nulList(diff),
      ...nulList(log)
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

function gitAsync(root: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('git', ['--no-optional-locks', ...args], {
      cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024
    }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
    child.stdin?.end();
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

/**
 * Reads the Stop hook payload from stdin. Waits at most `timeoutMs`: a pipe that never
 * closes must not hang the audit. A timeout, an oversized payload, or a stream error
 * is reported in `error`; a missing or unparsable payload is `transcriptPath: null`.
 */
export function readHookTranscriptPath(timeoutMs: number): Promise<{ transcriptPath: string | null; error: string | null }> {
  if (process.stdin.isTTY) return Promise.resolve({ transcriptPath: null, error: null });
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    const finish = (result: { transcriptPath: string | null; error: string | null }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.off('data', onData);
      process.stdin.off('end', onEnd);
      process.stdin.off('error', onError);
      process.stdin.pause();
      resolve(result);
    };
    const onData = (chunk: Buffer | string) => {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      bytes += buffer.length;
      if (bytes > HOOK_STDIN_MAX_BYTES) {
        finish({ transcriptPath: null, error: `more than ${HOOK_STDIN_MAX_BYTES} bytes` });
        return;
      }
      chunks.push(buffer);
    };
    const onEnd = () => finish({ transcriptPath: parseHookPayload(Buffer.concat(chunks).toString('utf8')), error: null });
    const onError = (error: Error) => finish({ transcriptPath: null, error: error.message.split('\n')[0] });
    const timer = setTimeout(() => finish({ transcriptPath: null, error: `stdin did not close within ${timeoutMs} ms` }), timeoutMs);
    process.stdin.on('data', onData);
    process.stdin.on('end', onEnd);
    process.stdin.on('error', onError);
    process.stdin.resume();
  });
}

function parseHookPayload(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as { transcript_path?: unknown };
    return typeof parsed.transcript_path === 'string' && parsed.transcript_path ? parsed.transcript_path : null;
  } catch {
    return null;
  }
}

/**
 * Streams a transcript (JSONL) in fixed-size chunks, so files over 2 GB are read too.
 * Each complete line is parsed as one record, exactly as a whole-file parse would.
 * Unparsable lines are skipped. A read failure returns `ok: false` with the cause.
 */
export function readSessionTranscript(transcriptPath: string, chunkBytes = SESSION_READ_CHUNK_BYTES): TranscriptRead {
  let fd: number;
  try {
    fd = openSync(transcriptPath, 'r');
  } catch (error) {
    return unreadable(transcriptPath, error);
  }
  const state: { startedAt: number; editedFiles: string[] } = { startedAt: Number.POSITIVE_INFINITY, editedFiles: [] };
  try {
    const buffer = Buffer.allocUnsafe(chunkBytes);
    // StringDecoder keeps a multi-byte character that is split across two chunks intact.
    const decoder = new StringDecoder('utf8');
    // Pieces of the line that is still open at the end of the current chunk.
    let open: string[] = [];
    const feed = (text: string) => {
      let start = 0;
      for (let newline = text.indexOf('\n', start); newline !== -1; newline = text.indexOf('\n', start)) {
        open.push(text.slice(start, newline));
        consumeLine(open.join(''), state);
        open = [];
        start = newline + 1;
      }
      if (start < text.length) open.push(text.slice(start));
    };
    let position = 0;
    for (;;) {
      const bytesRead = readSync(fd, buffer, 0, chunkBytes, position);
      if (bytesRead === 0) break;
      position += bytesRead;
      feed(decoder.write(buffer.subarray(0, bytesRead)));
    }
    feed(decoder.end());
    if (open.length > 0) consumeLine(open.join(''), state);
  } catch (error) {
    return unreadable(transcriptPath, error);
  } finally {
    closeSync(fd);
  }
  return Number.isFinite(state.startedAt)
    ? { ok: true, session: { startedAt: new Date(state.startedAt).toISOString(), editedFiles: state.editedFiles } }
    : { ok: false, reason: `session transcript is unreadable or carries no timestamp: ${transcriptPath}` };
}

function unreadable(transcriptPath: string, error: unknown): TranscriptRead {
  const cause = error instanceof Error ? error.message.split('\n')[0] : String(error);
  return { ok: false, reason: `session transcript is unreadable: ${transcriptPath} (${cause})` };
}

function consumeLine(line: string, state: { startedAt: number; editedFiles: string[] }) {
  let record: { timestamp?: unknown; message?: { content?: unknown } };
  try {
    record = JSON.parse(line);
  } catch {
    return;
  }
  const at = typeof record?.timestamp === 'string' ? Date.parse(record.timestamp) : Number.NaN;
  if (at < state.startedAt) state.startedAt = at;
  const content = record?.message?.content;
  if (!Array.isArray(content)) return;
  for (const block of content) {
    if (block?.type !== 'tool_use' || !editToolNames.has(block.name)) continue;
    const file = block.input?.file_path ?? block.input?.notebook_path;
    if (typeof file === 'string') state.editedFiles.push(file);
  }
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
