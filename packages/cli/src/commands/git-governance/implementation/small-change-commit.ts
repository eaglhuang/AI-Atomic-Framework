import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, truncateSync } from 'node:fs';
import path from 'node:path';

/**
 * Simplified small-change commit flow.
 *
 * Eligibility is decided only by a data-driven path whitelist (config/small-change-policy.json,
 * INV-ATM-009). A change that is not fully eligible is never downgraded: the caller
 * falls back to the ordinary governed commit path. The flow replaces the ScopeLock and
 * task-card requirement for whitelisted paths only, and leaves a trace in the commit
 * trailer plus an append-only log line.
 */

export const SMALL_CHANGE_POLICY_RELATIVE_PATH = 'config/small-change-policy.json';
export const SMALL_CHANGE_LOG_RELATIVE_PATH = '.atm/history/evidence/small-change-log.jsonl';
export const SMALL_CHANGE_TRAILER = 'ATM-Trace: small-change';
export const SMALL_CHANGE_POLICY_SCHEMA_ID = 'atm.smallChangePolicy.v1';
export const SMALL_CHANGE_LOG_SCHEMA_ID = 'atm.smallChangeLogEntry.v1';

export type SmallChangePolicy = {
  readonly schemaId: typeof SMALL_CHANGE_POLICY_SCHEMA_ID;
  readonly allow: readonly string[];
  readonly deny: readonly string[];
};

export type SmallChangePolicyRead =
  | { readonly ok: true; readonly policy: SmallChangePolicy }
  | { readonly ok: false; readonly reason: string };

export type SmallChangeEligibility = {
  readonly eligible: boolean;
  readonly files: readonly string[];
  readonly reasons: readonly string[];
};

export function normalizeSmallChangePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+/g, '/');
}

/** Glob to RegExp with the same semantics as the commit scope matcher: `**\/` is an optional prefix. */
export function smallChangeGlobToRegExp(pattern: string): RegExp {
  const escaped = normalizeSmallChangePath(pattern).toLowerCase()
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '@@GLOBSTAR_SLASH@@')
    .replace(/\*\*/g, '@@DOUBLESTAR@@')
    .replace(/\*/g, '[^/]*')
    .replace(/@@GLOBSTAR_SLASH@@/g, '(?:.*/)?')
    .replace(/@@DOUBLESTAR@@/g, '.*');
  return new RegExp(`^${escaped}$`);
}

export function smallChangePathMatches(filePath: string, pattern: string): boolean {
  return smallChangeGlobToRegExp(pattern).test(normalizeSmallChangePath(filePath).toLowerCase());
}

export function readSmallChangePolicy(cwd: string): SmallChangePolicyRead {
  const policyPath = path.join(cwd, SMALL_CHANGE_POLICY_RELATIVE_PATH);
  if (!existsSync(policyPath)) {
    return { ok: false, reason: `${SMALL_CHANGE_POLICY_RELATIVE_PATH} is absent; small-change flow is disabled.` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(policyPath, 'utf8'));
  } catch (error) {
    return { ok: false, reason: `${SMALL_CHANGE_POLICY_RELATIVE_PATH} is not valid JSON: ${(error as Error).message}` };
  }
  const candidate = parsed as { schemaId?: unknown; allow?: unknown; deny?: unknown } | null;
  if (!candidate || candidate.schemaId !== SMALL_CHANGE_POLICY_SCHEMA_ID) {
    return { ok: false, reason: `${SMALL_CHANGE_POLICY_RELATIVE_PATH} has an unexpected schemaId.` };
  }
  if (!isStringArray(candidate.allow) || !isStringArray(candidate.deny)) {
    return { ok: false, reason: `${SMALL_CHANGE_POLICY_RELATIVE_PATH} allow and deny must be string arrays.` };
  }
  if (candidate.allow.length === 0) {
    return { ok: false, reason: `${SMALL_CHANGE_POLICY_RELATIVE_PATH} allow list is empty; small-change flow is disabled.` };
  }
  return { ok: true, policy: { schemaId: SMALL_CHANGE_POLICY_SCHEMA_ID, allow: candidate.allow, deny: candidate.deny } };
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string' && entry.length > 0);
}

function isSafeRelativePath(filePath: string): boolean {
  const normalized = normalizeSmallChangePath(filePath);
  if (!normalized || path.isAbsolute(normalized) || /^[a-zA-Z]:/.test(normalized)) return false;
  return !normalized.split('/').includes('..');
}

/**
 * Pure eligibility decision. Every requested file must be whitelisted and not denied.
 * Files already staged in the shared index must all be part of the request, so the
 * flow never commits foreign staged bytes.
 */
export function evaluateSmallChangeEligibility(input: {
  readonly policy: SmallChangePolicy;
  readonly files: readonly string[];
  readonly stagedFiles: readonly string[];
}): SmallChangeEligibility {
  const files = [...new Set(input.files.map(normalizeSmallChangePath).filter(Boolean))].sort();
  const reasons: string[] = [];
  if (files.length === 0) reasons.push('no-files-requested');
  const staged = new Set(input.stagedFiles.map(normalizeSmallChangePath));
  for (const file of files) {
    if (!isSafeRelativePath(file)) {
      reasons.push(`unsafe-path:${file}`);
      continue;
    }
    if (input.policy.deny.some((pattern) => smallChangePathMatches(file, pattern))) {
      reasons.push(`denied:${file}`);
      continue;
    }
    if (!input.policy.allow.some((pattern) => smallChangePathMatches(file, pattern))) {
      reasons.push(`not-whitelisted:${file}`);
    }
  }
  for (const stagedFile of staged) {
    if (!files.includes(stagedFile)) reasons.push(`foreign-staged:${stagedFile}`);
  }
  return { eligible: reasons.length === 0, files, reasons };
}

export function buildSmallChangeLogEntry(input: {
  readonly at: string;
  readonly actorId: string;
  readonly parentSha: string | null;
  readonly subject: string;
  readonly files: readonly string[];
}): string {
  return `${JSON.stringify({
    schemaId: SMALL_CHANGE_LOG_SCHEMA_ID,
    at: input.at,
    actorId: input.actorId,
    parentSha: input.parentSha,
    subject: input.subject,
    trailer: SMALL_CHANGE_TRAILER,
    fileCount: input.files.length,
    files: input.files,
  })}\n`;
}

/** Append-only: the log is only ever extended, never rewritten. */
export function appendSmallChangeLog(cwd: string, line: string): void {
  const logPath = path.join(cwd, SMALL_CHANGE_LOG_RELATIVE_PATH);
  mkdirSync(path.dirname(logPath), { recursive: true });
  appendFileSync(logPath, line, 'utf8');
}

function readGit(cwd: string, args: readonly string[]): string {
  return execFileSync('git', [...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

export function readStagedFilesForSmallChange(cwd: string): string[] {
  const output = readGit(cwd, ['diff', '--cached', '--name-only']);
  return output ? output.split(/\r?\n/).map(normalizeSmallChangePath).filter(Boolean) : [];
}

export type SmallChangeCommitInput = {
  readonly cwd: string;
  readonly actorId: string;
  readonly gitName: string;
  readonly gitEmail: string;
  readonly message: string;
  readonly files: readonly string[];
  readonly dryRun: boolean;
  readonly now?: () => Date;
};

export type SmallChangeCommitOutcome =
  | { readonly kind: 'ineligible'; readonly reasons: readonly string[] }
  | {
      readonly kind: 'preview';
      readonly files: readonly string[];
      readonly trailers: readonly string[];
      readonly logLine: string;
    }
  | {
      readonly kind: 'committed';
      readonly commitSha: string;
      readonly files: readonly string[];
      readonly trailers: readonly string[];
      readonly logLine: string;
    };

/**
 * Decide and, when eligible, perform the small-change commit. Returns `ineligible`
 * without any write when the policy is absent or the change does not qualify, so the
 * caller can continue with the ordinary governed path.
 */
export function runSmallChangeCommit(input: SmallChangeCommitInput): SmallChangeCommitOutcome {
  const policyRead = readSmallChangePolicy(input.cwd);
  if (!policyRead.ok) return { kind: 'ineligible', reasons: [policyRead.reason] };
  const stagedBefore = readStagedFilesForSmallChange(input.cwd);
  const eligibility = evaluateSmallChangeEligibility({
    policy: policyRead.policy,
    files: input.files,
    stagedFiles: stagedBefore,
  });
  if (!eligibility.eligible) return { kind: 'ineligible', reasons: eligibility.reasons };

  const parentSha = readGit(input.cwd, ['rev-parse', '--verify', '--quiet', 'HEAD']) || null;
  const at = (input.now ?? (() => new Date()))().toISOString();
  const logLine = buildSmallChangeLogEntry({
    at, actorId: input.actorId, parentSha, subject: input.message, files: eligibility.files,
  });
  const trailers = [`ATM-Actor: ${input.actorId}`, SMALL_CHANGE_TRAILER];

  if (input.dryRun) {
    return { kind: 'preview', files: eligibility.files, trailers, logLine };
  }

  const logPath = path.join(input.cwd, SMALL_CHANGE_LOG_RELATIVE_PATH);
  const logSizeBefore = existsSync(logPath) ? statSync(logPath).size : 0;
  const stagePaths = [...eligibility.files, SMALL_CHANGE_LOG_RELATIVE_PATH];
  appendSmallChangeLog(input.cwd, logLine);
  try {
    execFileSync('git', ['add', '--', ...stagePaths], { cwd: input.cwd, stdio: 'ignore' });
    execFileSync('git', ['commit', '--message', input.message, '--message', trailers.join('\n')], {
      cwd: input.cwd,
      stdio: 'ignore',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: input.gitName,
        GIT_AUTHOR_EMAIL: input.gitEmail,
        GIT_COMMITTER_NAME: input.gitName,
        GIT_COMMITTER_EMAIL: input.gitEmail,
      },
    });
  } catch (error) {
    // The log must never record a commit that did not happen: roll back only our own line
    // and unstage only what this attempt added to the index.
    truncateSync(logPath, logSizeBefore);
    const unstage = stagePaths.filter((file) => !stagedBefore.includes(file));
    if (unstage.length > 0) {
      try {
        execFileSync('git', ['reset', '-q', '--', ...unstage], { cwd: input.cwd, stdio: 'ignore' });
      } catch {
        // Leave the index as-is; the caller surfaces the original commit failure.
      }
    }
    throw error;
  }
  const commitSha = readGit(input.cwd, ['rev-parse', 'HEAD']);
  return { kind: 'committed', commitSha, files: eligibility.files, trailers, logLine };
}
