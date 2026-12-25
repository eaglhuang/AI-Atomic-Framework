import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

/** Scan cache: bytes before the last newline already folded into the cached result. */
const SCAN_CACHE_VERSION = 1;
const SCAN_FINGERPRINT_BYTES = 4096;
const NEWLINE_BYTE = 0x0a;
// JSON.stringify writes no spaces, and an unescaped quote after "tool_use" only closes a string value.
// Lines without this marker hold no tool_use block, so they are never parsed for edits.
const TOOL_USE_MARKER = Buffer.from('tool_use"');
const TIMESTAMP_KEY = Buffer.from('"timestamp"');

type ScanState = { startedAt: number; editedFiles: Set<string> };

/**
 * Streams a transcript (JSONL) in fixed-size chunks, so files over 2 GB are read too.
 * Lines are split on raw bytes and only lines that can hold an edit are parsed as JSON.
 * The earliest timestamp is taken from every `"timestamp"` key, so it is never later than
 * a whole-file parse would find. Unparsable lines are skipped. A read failure returns `ok: false`.
 * A scan cache (keyed by path) lets a later call read only the bytes appended since the last one.
 */
export function readSessionTranscript(
  transcriptPath: string,
  chunkBytes = SESSION_READ_CHUNK_BYTES,
  cacheDir: string | null = defaultScanCacheDir()
): TranscriptRead {
  let fd: number;
  try {
    fd = openSync(transcriptPath, 'r');
  } catch (error) {
    return unreadable(transcriptPath, error);
  }
  try {
    const size = fstatSync(fd).size;
    const cacheFile = cacheDir ? path.join(cacheDir, `${sha256Hex(path.resolve(transcriptPath))}.json`) : null;
    const cached = cacheFile ? loadScanCache(cacheFile, transcriptPath, fd, size) : null;
    const base: ScanState = cached
      ? { startedAt: cached.startedAt, editedFiles: cached.editedFiles }
      : { startedAt: Number.POSITIVE_INFINITY, editedFiles: new Set<string>() };
    const { committed, pending } = scanTranscript(fd, cached ? cached.committed : 0, chunkBytes, base);
    // The unterminated last line counts for this read only; the cache stops before it.
    const tail: ScanState = { startedAt: Number.POSITIVE_INFINITY, editedFiles: new Set<string>() };
    if (pending.length > 0) consumeLine(Buffer.concat(pending), tail);
    if (cacheFile && (!cached || cached.committed !== committed)) {
      saveScanCache(cacheFile, transcriptPath, fd, committed, base);
    }
    const startedAt = Math.min(base.startedAt, tail.startedAt);
    if (!Number.isFinite(startedAt)) {
      return { ok: false, reason: `session transcript is unreadable or carries no timestamp: ${transcriptPath}` };
    }
    return {
      ok: true,
      session: {
        startedAt: new Date(startedAt).toISOString(),
        editedFiles: [...base.editedFiles, ...tail.editedFiles]
      }
    };
  } catch (error) {
    return unreadable(transcriptPath, error);
  } finally {
    closeSync(fd);
  }
}

function defaultScanCacheDir(): string {
  return path.join(os.tmpdir(), 'atm-transcript-scan-cache');
}

/** Feeds every complete line from `from` to end of file into `state`. Returns the offset after the last newline. */
function scanTranscript(fd: number, from: number, chunkBytes: number, state: ScanState): { committed: number; pending: Buffer[] } {
  const buffer = Buffer.allocUnsafe(chunkBytes);
  let position = from;
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  for (;;) {
    const bytesRead = readSync(fd, buffer, 0, chunkBytes, position);
    if (bytesRead === 0) break;
    const chunk = buffer.subarray(0, bytesRead);
    let lineStart = 0;
    let newline = chunk.indexOf(NEWLINE_BYTE, 0);
    while (newline !== -1) {
      const head = chunk.subarray(lineStart, newline);
      consumeLine(pending.length > 0 ? Buffer.concat([...pending, head]) : head, state);
      pending = [];
      pendingBytes = 0;
      lineStart = newline + 1;
      newline = chunk.indexOf(NEWLINE_BYTE, lineStart);
    }
    if (lineStart < bytesRead) {
      // The chunk buffer is reused, so the open line is copied out.
      const rest = Buffer.from(chunk.subarray(lineStart));
      pending.push(rest);
      pendingBytes += rest.length;
    }
    position += bytesRead;
  }
  return { committed: position - pendingBytes, pending };
}

function consumeLine(line: Buffer, state: ScanState) {
  if (line.indexOf(TOOL_USE_MARKER) === -1) {
    noteTimestamps(line, state);
    return;
  }
  let record: { timestamp?: unknown; message?: { content?: unknown } };
  try {
    record = JSON.parse(line.toString('utf8'));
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
    if (typeof file === 'string') state.editedFiles.add(file);
  }
}

/**
 * Takes the earliest `"timestamp": "..."` value on a line without parsing it. This can also see a
 * nested timestamp key, which only moves the start earlier, so no changed file is ever dropped.
 * A value with escapes falls back to a full parse of the line.
 */
function noteTimestamps(line: Buffer, state: ScanState) {
  for (let at = line.indexOf(TIMESTAMP_KEY, 0); at !== -1; at = line.indexOf(TIMESTAMP_KEY, at + 1)) {
    let i = at + TIMESTAMP_KEY.length;
    while (i < line.length && isJsonSpace(line[i])) i += 1;
    if (line[i] !== 0x3a) continue;
    i += 1;
    while (i < line.length && isJsonSpace(line[i])) i += 1;
    if (line[i] !== 0x22) continue;
    const close = line.indexOf(0x22, i + 1);
    if (close === -1) continue;
    const raw = line.subarray(i + 1, close);
    if (raw.indexOf(0x5c) !== -1) {
      noteExactTimestamp(line, state);
      return;
    }
    const at2 = Date.parse(raw.toString('utf8'));
    if (at2 < state.startedAt) state.startedAt = at2;
  }
}

function noteExactTimestamp(line: Buffer, state: ScanState) {
  try {
    const record = JSON.parse(line.toString('utf8')) as { timestamp?: unknown };
    const at = typeof record?.timestamp === 'string' ? Date.parse(record.timestamp) : Number.NaN;
    if (at < state.startedAt) state.startedAt = at;
  } catch {
    // Not JSON: the exact reader skips this line too.
  }
}

function isJsonSpace(byte: number): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Digest of the bytes in [from, to). Null when the file is shorter than `to`. */
function digestRange(fd: number, from: number, to: number): string | null {
  const length = to - from;
  const buffer = Buffer.allocUnsafe(length);
  let filled = 0;
  while (filled < length) {
    const read = readSync(fd, buffer, filled, length - filled, from + filled);
    if (read === 0) return null;
    filled += read;
  }
  return createHash('sha256').update(buffer).digest('hex');
}

function fingerprints(fd: number, committed: number): { head: string | null; tail: string | null } {
  return {
    head: digestRange(fd, 0, Math.min(SCAN_FINGERPRINT_BYTES, committed)),
    tail: digestRange(fd, Math.max(0, committed - SCAN_FINGERPRINT_BYTES), committed)
  };
}

/** A cache is used only when the file still starts and continues where the cached scan stopped. Otherwise null, and the whole file is read. */
function loadScanCache(cacheFile: string, transcriptPath: string, fd: number, size: number): { committed: number; startedAt: number; editedFiles: Set<string> } | null {
  try {
    const cache = JSON.parse(readFileSync(cacheFile, 'utf8')) as {
      version?: unknown; transcriptPath?: unknown; committed?: unknown; head?: unknown; tail?: unknown; startedAt?: unknown; editedFiles?: unknown;
    };
    const resolved = path.resolve(transcriptPath);
    if (cache.version !== SCAN_CACHE_VERSION || cache.transcriptPath !== resolved) return null;
    if (typeof cache.committed !== 'number' || !Number.isSafeInteger(cache.committed) || cache.committed <= 0 || cache.committed > size) return null;
    if (!Array.isArray(cache.editedFiles) || !cache.editedFiles.every((file) => typeof file === 'string')) return null;
    if (cache.startedAt !== null && typeof cache.startedAt !== 'number') return null;
    const now = fingerprints(fd, cache.committed);
    if (now.head === null || now.tail === null || now.head !== cache.head || now.tail !== cache.tail) return null;
    return {
      committed: cache.committed,
      startedAt: typeof cache.startedAt === 'number' ? cache.startedAt : Number.POSITIVE_INFINITY,
      editedFiles: new Set(cache.editedFiles as string[])
    };
  } catch {
    return null;
  }
}

/** Best effort. A failed write only means the next read starts from byte 0. */
function saveScanCache(cacheFile: string, transcriptPath: string, fd: number, committed: number, state: ScanState) {
  try {
    if (committed <= 0) return;
    const { head, tail } = fingerprints(fd, committed);
    if (head === null || tail === null) return;
    const record = {
      version: SCAN_CACHE_VERSION,
      transcriptPath: path.resolve(transcriptPath),
      committed,
      head,
      tail,
      startedAt: Number.isFinite(state.startedAt) ? state.startedAt : null,
      editedFiles: [...state.editedFiles]
    };
    mkdirSync(path.dirname(cacheFile), { recursive: true });
    const temp = `${cacheFile}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(record), 'utf8');
    renameSync(temp, cacheFile);
  } catch {
    // Ignored on purpose: the cache is an optimization only.
  }
}

function unreadable(transcriptPath: string, error: unknown): TranscriptRead {
  const cause = error instanceof Error ? error.message.split('\n')[0] : String(error);
  return { ok: false, reason: `session transcript is unreadable: ${transcriptPath} (${cause})` };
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
