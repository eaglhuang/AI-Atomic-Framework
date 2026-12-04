import { writeCloseAtomic } from '../taskflow/close-attempt.ts';
import { assertActiveCloseLease } from '../taskflow/close-transaction-mutex.ts';
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fsyncBestEffort } from '../../../../core/src/broker/fsync-best-effort.ts';
import { normalizeTaskId } from './task-import-validators.ts';
import { normalizeRelativePath } from './task-file-io-helpers.ts';
import { CliError, quoteCliValue, relativePathFrom } from '../shared.ts';
import { inspectGitIndexOwnership } from '../git-index-ownership.ts';
import { evaluateCloseWindowStagedIndexAdmission } from './close-window-staged-index-admission.ts';
import { closeRecoveryCommand, inspectCloseHolderLiveness } from './close-holder-liveness.ts';
import {
  classifyCloseWindowUnexpectedStaged,
  residueDisclosure,
  EMPTY_CLOSE_WINDOW_RESIDUE_DISCLOSURE,
  type CloseWindowResidueDisclosure,
  type CloseWindowResidueOwnership
} from './close-window-residue-classification.ts';

export const CLOSE_WINDOW_STAGED_INDEX_LOCK_SCHEMA_ID = 'atm.closeWindowStagedIndexLock.v1';

/**
 * Classify staged entries for diagnosis only.
 *
 * This runs where admission already ran, reads only, and cannot change what
 * blocks: the classifier narrows a block's wording and recovery command, never
 * its verdict. Deferral, the lease publication order, and the foreign staged
 * snapshot and restore contract are untouched.
 */
function diagnoseUnexpectedStaged(cwd: string, unexpectedStagedFiles: readonly string[]): CloseWindowResidueDisclosure {
  if (unexpectedStagedFiles.length === 0) return EMPTY_CLOSE_WINDOW_RESIDUE_DISCLOSURE;
  try {
    return residueDisclosure(classifyCloseWindowUnexpectedStaged({ cwd, unexpectedStagedFiles }));
  } catch {
    // Diagnosis must never decide a close. An unreadable evidence directory
    // leaves the original foreign-staged treatment exactly as it was.
    return EMPTY_CLOSE_WINDOW_RESIDUE_DISCLOSURE;
  }
}

export type CloseWindowStagedIndexLockOutcome = 'committed' | 'rolled_back' | 'aborted';

export interface CloseWindowForeignStagedTaskReport {
  readonly taskId: string;
  readonly stagedFiles: readonly string[];
  readonly restoreChoice: string;
  readonly deferCommand: string;
}

export interface CloseWindowStagedIndexLockRecord {
  readonly schemaId: typeof CLOSE_WINDOW_STAGED_INDEX_LOCK_SCHEMA_ID;
  readonly specVersion: '0.1.0';
  readonly taskId: string;
  readonly actorId: string;
  readonly acquiredAt: string;
  readonly status: 'active' | 'released';
  readonly expectedStageFiles: readonly string[];
  readonly foreignStagedSnapshotPath: string | null;
  readonly foreignStagedEntries: readonly ForeignStagedIndexEntry[];
  /**
   * Staged paths this close proved are recorded reconciliation debt, each named
   * with the receipt that proved it. Disclosure only: what deferral parks and
   * restores is unchanged, and nothing here decides a close. Recording the
   * owner per path is what makes a later cross-task authority decision
   * expressible at all — until now the window could not tell its own receipt's
   * residue from another card's.
   */
  readonly provenResidueEntries: readonly CloseWindowResidueOwnership[];
  readonly unexpectedStagedTasks: readonly CloseWindowForeignStagedTaskReport[];
  readonly releasedAt: string | null;
  readonly releaseOutcome: CloseWindowStagedIndexLockOutcome | null;
}

export interface CloseWindowStagedIndexLockReport {
  readonly schemaId: typeof CLOSE_WINDOW_STAGED_INDEX_LOCK_SCHEMA_ID;
  readonly ok: boolean;
  readonly lockPath: string | null;
  readonly lock: CloseWindowStagedIndexLockRecord | null;
  readonly unexpectedStagedTasks: readonly CloseWindowForeignStagedTaskReport[];
  readonly foreignStagedSnapshotPath: string | null;
  readonly blockedCode: string | null;
  readonly blockedSummary: string | null;
  /**
   * Set only when staged entries were proved to be this repository's own
   * unreconciled commits. Diagnosis, not authority: it names the drain that
   * clears the recorded debt instead of the defer that would recreate it.
   */
  readonly residueDrainCommand?: string | null;
  /** One drain command per distinct receipt owner, so the set is fully recoverable. */
  readonly residueDrainCommands?: readonly string[];
  readonly provenResidueEntries?: readonly CloseWindowResidueOwnership[];
  readonly handoffWait?: {
    readonly waitedForTaskId: string;
    readonly waitedMs: number;
    readonly attempts: number;
    readonly disposition: 'not-required' | 'acquired-after-release' | 'timed-out';
  };
}

function resolveGitExecutable(): string {
  const configured = process.env.ATM_GIT_EXECUTABLE?.trim();
  if (configured && existsSync(configured)) {
    return configured;
  }
  if (process.platform === 'win32') {
    const windowsGit = 'C:\\Program Files\\Git\\cmd\\git.exe';
    if (existsSync(windowsGit)) {
      return windowsGit;
    }
  }
  return 'git';
}

function closeWindowStagedIndexLockPath(cwd: string): string {
  return path.join(cwd, '.atm', 'runtime', 'locks', 'close-window-staged-index.lock.json');
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) => left.localeCompare(right));
}

function readStagedFiles(repoRoot: string): string[] {
  try {
    return uniqueSorted(execFileSync(resolveGitExecutable(), ['diff', '--cached', '--name-only', '-z'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).split('\0'));
  } catch {
    return [];
  }
}

function extractGovernanceTaskId(filePath: string): string | null {
  const normalized = normalizeRelativePath(filePath);
  if (!normalized.startsWith('.atm/history/')) return null;
  const tasksMatch = normalized.match(/^\.atm\/history\/tasks\/([^/]+)\.json$/i);
  if (tasksMatch) return normalizeTaskId(tasksMatch[1]);
  const evidenceMatch = normalized.match(/^\.atm\/history\/evidence\/([^/.]+)(?:\.[^/]+)?$/i);
  if (evidenceMatch) return normalizeTaskId(evidenceMatch[1]);
  const eventMatch = normalized.match(/^\.atm\/history\/task-events\/([^/]+)\//i);
  if (eventMatch) return normalizeTaskId(eventMatch[1]);
  return null;
}

export function inspectForeignStagedTasksForCloseWindow(input: {
  cwd: string;
  taskId: string;
  expectedStageFiles: readonly string[];
}): CloseWindowForeignStagedTaskReport[] {
  const expected = new Set(uniqueSorted(input.expectedStageFiles));
  const stagedFiles = readStagedFiles(input.cwd);
  const unexpected = stagedFiles.filter((filePath) => !expected.has(filePath));
  const ownership = inspectGitIndexOwnership({
    cwd: input.cwd,
    taskId: input.taskId,
    stagedFiles: unexpected
  });
  const grouped = new Map<string, string[]>();
  for (const entry of ownership.foreignActiveStaged) {
    if (!entry.ownerTaskId) continue;
    const bucket = grouped.get(entry.ownerTaskId) ?? [];
    bucket.push(entry.path);
    grouped.set(entry.ownerTaskId, bucket);
  }
  return [...grouped.entries()].map(([foreignTaskId, files]) => {
    const uniqueFiles = uniqueSorted(files);
    return {
      taskId: foreignTaskId,
      stagedFiles: uniqueFiles,
      restoreChoice: `Do not silently unstage ${foreignTaskId}. Wait for that agent to commit, request a Broker index lane, or use an explicit ATM stage-override lease if the human approved disrupting another active agent.`,
      deferCommand: `node atm.mjs git lease stage-override --task ${input.taskId} --actor <actor-id> --paths ${uniqueFiles.map(quoteCliValue).join(',')} --reason "<human-approved reason>" --json`
    };
  });
}

function readCloseWindowStagedIndexLock(cwd: string): CloseWindowStagedIndexLockRecord | null {
  const lockPath = closeWindowStagedIndexLockPath(cwd);
  if (!existsSync(lockPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(lockPath, 'utf8')) as CloseWindowStagedIndexLockRecord;
    if (parsed?.schemaId !== CLOSE_WINDOW_STAGED_INDEX_LOCK_SCHEMA_ID) return null;
    // A record written before ownership disclosure existed carries no entries;
    // it reads as an empty set rather than an absent field, so every consumer
    // sees one shape.
    return Array.isArray(parsed.provenResidueEntries) ? parsed : { ...parsed, provenResidueEntries: [] };
  } catch {
    return null;
  }
}

interface ForeignStagedIndexEntry {
  readonly path: string;
  /** Null represents an intentional staged deletion. */
  readonly mode: string | null;
  /** Null represents an intentional staged deletion. */
  readonly blobId: string | null;
  /** The task receipt that established ownership of this staged path. */
  readonly receiptTaskId: string | null;
}

const INDEX_LOCK_RETRY_DELAYS_MS = [25, 50, 100, 200, 400, 800, 1600] as const;
const CLOSE_WINDOW_HANDOFF_POLL_MS = 100;
const CLOSE_WINDOW_HANDOFF_MAX_WAIT_MS = 120_000;

function isGitIndexLockContention(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /(?:index\.lock|unable to create .*\.git[\\/]index\.lock)/i.test(message);
}

function waitForIndexLockRetry(delayMs: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
}

/**
 * Runs one index mutation through a deliberately bounded retry window.
 * A close window never steals a live Git lock: it merely tolerates the short
 * hand-off interval after a child commit/hook releases the shared index.
 */
export function runGitIndexMutationWithRetry(input: {
  readonly cwd: string;
  readonly args: readonly string[];
  readonly operation: string;
  readonly run?: () => void;
}): void {
  assertActiveCloseLease();
  for (let attempt = 0; ; attempt += 1) {
    try {
      (input.run ?? (() => execFileSync(resolveGitExecutable(), input.args, {
        cwd: input.cwd,
        stdio: ['ignore', 'pipe', 'pipe']
      })))();
      return;
    } catch (error) {
      const delayMs = INDEX_LOCK_RETRY_DELAYS_MS[attempt];
      if (!isGitIndexLockContention(error) || delayMs === undefined) {
        if (isGitIndexLockContention(error)) {
          throw new CliError('ATM_CLOSE_WINDOW_FOREIGN_STAGED_TASKS', `Close window could not ${input.operation} because Git's shared index remained busy.`, {
            exitCode: 1,
            details: {
              recoveryState: 'index-lock-timeout',
              operation: input.operation,
              attempts: attempt + 1,
              remediation: 'Keep the close-window record and durable restore identity intact. Wait for the active Git operation to finish, then retry the governed close or rollback path.'
            }
          });
        }
        throw error;
      }
      waitForIndexLockRetry(delayMs);
    }
  }
}

function readStagedIndexEntries(cwd: string, files: readonly string[], receiptTaskIds = new Map<string, string>()): ForeignStagedIndexEntry[] {
  const requested = uniqueSorted(files);
  if (requested.length === 0) return [];
  const output = execFileSync(resolveGitExecutable(), ['ls-files', '-s', '-z', '--', ...requested], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const present = new Map(output.split('\0').flatMap((line) => {
    const match = /^(\d+) ([0-9a-f]{40,}) 0\t([\s\S]+)$/.exec(line);
    return match ? [{ mode: match[1], blobId: match[2], path: match[3] }] : [];
  }).filter((entry) => entry.path).map((entry) => [entry.path, entry] as const));
  return requested.map((filePath) => {
    const entry = present.get(filePath);
    return {
      ...(entry ?? { path: filePath, mode: null, blobId: null }),
      receiptTaskId: receiptTaskIds.get(filePath) ?? null
    };
  });
}

function writeForeignStagedSnapshot(cwd: string, taskId: string, files: readonly string[], receiptTaskIds = new Map<string, string>()): { snapshotPath: string; entries: ForeignStagedIndexEntry[] } {
  const entries = readStagedIndexEntries(cwd, files, receiptTaskIds);
  const snapshotPath = `.atm/runtime/snapshots/close-window-foreign-staged-${taskId}-${Date.now()}.json`;
  mkdirSync(path.dirname(path.join(cwd, snapshotPath)), { recursive: true });
  persistCloseWindow(path.join(cwd, snapshotPath), `${JSON.stringify({
    schemaId: 'atm.closeWindowForeignStagedSnapshot.v1',
    taskId,
    createdAt: new Date().toISOString(),
    files: uniqueSorted(files),
    entries
  }, null, 2)}\n`);
  return { snapshotPath, entries };
}

function restoreForeignStagedEntries(cwd: string, entries: readonly ForeignStagedIndexEntry[], recoveryReference: string): void {
  if (entries.length === 0) {
    throw new CliError('ATM_CLOSE_WINDOW_FOREIGN_STAGED_TASKS', 'Close window cannot restore a legacy or incomplete foreign staged snapshot.', {
      exitCode: 1,
      details: {
        recoveryState: 'restore-snapshot-incomplete',
        snapshotPath: recoveryReference,
        remediation: 'The close-window lock and recovery snapshot were retained. Repair the durable snapshot before retrying release; do not delete the snapshot or claim success.'
      }
    });
  }
  // Validate the whole set before any restore: another writer's newer stage
  // must never be overwritten, including during a repeated recovery.
  const current = readStagedIndexEntries(cwd, entries.map(e => e.path));
  const same = (a: ForeignStagedIndexEntry, b: ForeignStagedIndexEntry) => a.mode === b.mode && a.blobId === b.blobId;
  for (let i = 0; i < entries.length; i++) {
    const original = entries[i];
    const head = execFileSync(resolveGitExecutable(), ['ls-tree', '-z', 'HEAD', '--', original.path], { cwd, encoding: 'utf8' });
    const match = /^(\d+) blob ([0-9a-f]+)\t/.exec(head);
    const parked = { ...original, mode: match?.[1] ?? null, blobId: match?.[2] ?? null };
    if (!same(current[i], original) && !same(current[i], parked)) throw new CliError('ATM_CLOSE_WINDOW_FOREIGN_STAGED_TASKS', 'Foreign index changed after parking; retain the recovery record and resolve ownership before release.', { exitCode: 1 });
  }
  for (const entry of entries) {
    const args = entry.mode === null || entry.blobId === null
      ? ['update-index', '--force-remove', '--', entry.path]
      : ['update-index', '--add', '--cacheinfo', `${entry.mode},${entry.blobId},${entry.path}`];
    runGitIndexMutationWithRetry({
      cwd,
      args,
      operation: `restore foreign staged entry ${entry.path}`
    });
  }
  const restored = readStagedIndexEntries(cwd, entries.map((entry) => entry.path));
  const describe = (entry: ForeignStagedIndexEntry) => `${entry.mode ?? 'deleted'}:${entry.blobId ?? 'deleted'}:${entry.path}`;
  const expected = entries.map(describe).sort();
  const actual = restored.map(describe).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new CliError('ATM_CLOSE_WINDOW_FOREIGN_STAGED_TASKS', 'Close window restored foreign staged entries but byte-identity verification failed.', {
      exitCode: 1,
      details: {
        recoveryState: 'restore-verification-failed',
        snapshotPath: recoveryReference,
        expected,
        actual,
        remediation: 'The close-window lock and recovery snapshot were retained. Do not finalize the close until the foreign index entries match the durable snapshot byte-for-byte.'
      }
    });
  }
}

function deferForeignStagedFiles(cwd: string, taskId: string, files: readonly string[], ownership: readonly CloseWindowForeignStagedTaskReport[] = [], persist?: (snapshot: { snapshotPath: string; entries: ForeignStagedIndexEntry[] }) => void): { snapshotPath: string; entries: ForeignStagedIndexEntry[] } | null {
  const normalizedFiles = uniqueSorted(files);
  if (normalizedFiles.length === 0) return null;
  const receiptTaskIds = new Map<string, string>();
  for (const owner of ownership) {
    for (const filePath of owner.stagedFiles) {
      receiptTaskIds.set(normalizeRelativePath(filePath), normalizeTaskId(owner.taskId));
    }
  }
  const snapshot = writeForeignStagedSnapshot(cwd, taskId, normalizedFiles, receiptTaskIds);
  persist?.(snapshot);
  runGitIndexMutationWithRetry({
    cwd,
    args: ['restore', '--staged', '--', ...files],
    operation: 'defer foreign staged entries'
  });
  return snapshot;
}

function cleanupForeignStagedSnapshot(cwd: string, snapshotPath: string | null) {
  assertActiveCloseLease();
  if (!snapshotPath) return;
  const absolutePath = path.join(cwd, snapshotPath);
  if (!existsSync(absolutePath)) return;
  try {
    unlinkSync(absolutePath);
  } catch {
    // best-effort runtime residue cleanup
  }
}

export function inspectCloseWindowStagedIndexAdmission(input: {
  cwd: string;
  taskId: string;
  expectedStageFiles: readonly string[];
  deferForeignStaged?: boolean;
}): CloseWindowStagedIndexLockReport {
  assertActiveCloseLease();
  const existing = readCloseWindowStagedIndexLock(input.cwd);
  const unexpectedStagedTasks = inspectForeignStagedTasksForCloseWindow(input);
  const expected = new Set(uniqueSorted(input.expectedStageFiles));
  const unexpectedStagedFiles = readStagedFiles(input.cwd).filter((filePath) => !expected.has(filePath));
  const diagnosis = diagnoseUnexpectedStaged(input.cwd, unexpectedStagedFiles);
  const decision = evaluateCloseWindowStagedIndexAdmission({ taskId: normalizeTaskId(input.taskId), activeLockTaskId: existing?.status === 'active' ? existing.taskId : null,
    unexpectedStagedFiles, unexpectedStagedTaskIds: unexpectedStagedTasks.map((entry) => entry.taskId), deferForeignStaged: input.deferForeignStaged === true,
    provenResidueFiles: diagnosis.provenResidueFiles, residueDrainCommand: diagnosis.residueDrainCommand });
  return { schemaId: CLOSE_WINDOW_STAGED_INDEX_LOCK_SCHEMA_ID, ok: decision.ok,
    lockPath: relativePathFrom(input.cwd, closeWindowStagedIndexLockPath(input.cwd)), lock: existing, unexpectedStagedTasks,
    foreignStagedSnapshotPath: existing?.foreignStagedSnapshotPath ?? null, blockedCode: decision.blockedCode, blockedSummary: decision.blockedSummary,
    residueDrainCommand: diagnosis.residueDrainCommand, residueDrainCommands: diagnosis.residueDrainCommands,
    provenResidueEntries: diagnosis.provenResidueEntries };
}

export function acquireCloseWindowStagedIndexLock(input: {
  cwd: string;
  taskId: string;
  actorId: string;
  expectedStageFiles: readonly string[];
  deferForeignStaged?: boolean;
  waitForHandoff?: boolean;
  maxHandoffWaitMs?: number;
  waitForHandoffPoll?: (delayMs: number) => void;
}): CloseWindowStagedIndexLockReport {
  assertActiveCloseLease();
  const lockPath = closeWindowStagedIndexLockPath(input.cwd);
  const firstExisting = readCloseWindowStagedIndexLock(input.cwd);
  let existing = firstExisting;
  let handoffAttempts = 0;
  const handoffStartedAt = Date.now();
  const maxHandoffWaitMs = input.maxHandoffWaitMs ?? CLOSE_WINDOW_HANDOFF_MAX_WAIT_MS;
  while (input.waitForHandoff === true
    && existing?.status === 'active'
    && existing.taskId !== normalizeTaskId(input.taskId)
    && Date.now() - handoffStartedAt < maxHandoffWaitMs) {
    handoffAttempts += 1;
    (input.waitForHandoffPoll ?? waitForIndexLockRetry)(CLOSE_WINDOW_HANDOFF_POLL_MS);
    existing = readCloseWindowStagedIndexLock(input.cwd);
  }
  const handoffWait = firstExisting?.status === 'active' && firstExisting.taskId !== normalizeTaskId(input.taskId)
    ? {
      waitedForTaskId: firstExisting.taskId,
      waitedMs: Date.now() - handoffStartedAt,
      attempts: handoffAttempts,
      disposition: existing?.status === 'active' && existing.taskId !== normalizeTaskId(input.taskId)
        ? 'timed-out' as const
        : 'acquired-after-release' as const
    }
    : {
      waitedForTaskId: normalizeTaskId(input.taskId),
      waitedMs: 0,
      attempts: 0,
      disposition: 'not-required' as const
    };
  const unexpectedStagedTasks = inspectForeignStagedTasksForCloseWindow({
    cwd: input.cwd,
    taskId: input.taskId,
    expectedStageFiles: input.expectedStageFiles
  });
  const expectedStageFiles = new Set(uniqueSorted(input.expectedStageFiles));
  const unexpectedStagedFiles = readStagedFiles(input.cwd).filter((filePath) => !expectedStageFiles.has(filePath));
  const acquireDiagnosis = diagnoseUnexpectedStaged(input.cwd, unexpectedStagedFiles);
  const admission = evaluateCloseWindowStagedIndexAdmission({ taskId: normalizeTaskId(input.taskId), activeLockTaskId: existing?.status === 'active' ? existing.taskId : null,
    unexpectedStagedFiles, unexpectedStagedTaskIds: unexpectedStagedTasks.map((entry) => entry.taskId), deferForeignStaged: input.deferForeignStaged === true,
    provenResidueFiles: acquireDiagnosis.provenResidueFiles, residueDrainCommand: acquireDiagnosis.residueDrainCommand });
  if (!admission.ok) {
    return {
      schemaId: CLOSE_WINDOW_STAGED_INDEX_LOCK_SCHEMA_ID,
      ok: false,
      lockPath: relativePathFrom(input.cwd, lockPath),
      lock: existing,
      unexpectedStagedTasks,
      foreignStagedSnapshotPath: existing?.foreignStagedSnapshotPath ?? null,
      blockedCode: admission.blockedCode,
      blockedSummary: admission.blockedSummary,
      residueDrainCommand: acquireDiagnosis.residueDrainCommand,
      residueDrainCommands: acquireDiagnosis.residueDrainCommands,
      provenResidueEntries: acquireDiagnosis.provenResidueEntries,
      handoffWait
    };
  }
  // Publish the coordination lease before touching Git's shared index.  The
  // former order parked foreign entries first, leaving an index-lock race.
  let record: CloseWindowStagedIndexLockRecord = {
    schemaId: CLOSE_WINDOW_STAGED_INDEX_LOCK_SCHEMA_ID,
    specVersion: '0.1.0',
    taskId: normalizeTaskId(input.taskId),
    actorId: input.actorId,
    acquiredAt: new Date().toISOString(),
    status: 'active',
    expectedStageFiles: uniqueSorted(input.expectedStageFiles),
    foreignStagedSnapshotPath: null,
    foreignStagedEntries: [],
    provenResidueEntries: acquireDiagnosis.provenResidueEntries,
    unexpectedStagedTasks,
    releasedAt: null,
    releaseOutcome: null
  };
  mkdirSync(path.dirname(lockPath), { recursive: true });
  persistCloseWindow(lockPath, `${JSON.stringify(record, null, 2)}\n`);
  try {
    if (unexpectedStagedFiles.length > 0 && input.deferForeignStaged) {
      deferForeignStagedFiles(input.cwd, input.taskId, unexpectedStagedFiles, unexpectedStagedTasks, (snapshot) => {
        record = { ...record, foreignStagedSnapshotPath: snapshot.snapshotPath, foreignStagedEntries: snapshot.entries };
        persistCloseWindow(lockPath, `${JSON.stringify(record, null, 2)}\n`);
      });
    }
  } catch (error) {
    // Preserve durable restore identity if parking failed partway.
    throw error;
  }
  return {
    schemaId: CLOSE_WINDOW_STAGED_INDEX_LOCK_SCHEMA_ID,
    ok: true,
    lockPath: relativePathFrom(input.cwd, lockPath),
    lock: record,
    unexpectedStagedTasks,
    foreignStagedSnapshotPath: record.foreignStagedSnapshotPath,
    blockedCode: null,
    blockedSummary: null,
    residueDrainCommand: acquireDiagnosis.residueDrainCommand,
    residueDrainCommands: acquireDiagnosis.residueDrainCommands,
    provenResidueEntries: record.provenResidueEntries,
    handoffWait
  };
}

export function assertCloseWindowStagingAllowed(input: {
  cwd: string;
  taskId: string;
  operation: string;
}): void {
  assertActiveCloseLease();
  const lock = readCloseWindowStagedIndexLock(input.cwd);
  if (!lock || lock.status !== 'active') return;
  if (lock.taskId === normalizeTaskId(input.taskId)) return;
  // A holder whose close process is gone can never release the lock itself;
  // point at the governed recovery lane instead of a read-only status (#373).
  const holder = inspectCloseHolderLiveness({ cwd: input.cwd, taskId: lock.taskId, lockAcquiredAt: lock.acquiredAt });
  throw new CliError('ATM_CLOSE_WINDOW_STAGED_INDEX_LOCKED', `Close window staged-index lock held by ${lock.taskId} blocks ${input.operation}.${holder.alive ? '' : ` The holder's close process is gone (${holder.reason}); recover or abort it through the governed recovery lane.`}`, {
    exitCode: 1,
    details: {
      lockTaskId: lock.taskId,
      operation: input.operation,
      lockPath: relativePathFrom(input.cwd, closeWindowStagedIndexLockPath(input.cwd)),
      holderAlive: holder.alive,
      holderLivenessReason: holder.reason,
      requiredCommand: holder.alive ? `node atm.mjs tasks status --task ${lock.taskId} --json` : closeRecoveryCommand(lock.taskId, 'recover')
    }
  });
}

export function releaseCloseWindowStagedIndexLock(input: {
  cwd: string;
  taskId: string;
  actorId: string;
  outcome: CloseWindowStagedIndexLockOutcome;
}): CloseWindowStagedIndexLockRecord | null {
  assertActiveCloseLease();
  const lockPath = closeWindowStagedIndexLockPath(input.cwd);
  const existing = readCloseWindowStagedIndexLock(input.cwd);
  if (!existing || existing.status !== 'active') return null;
  if (existing.taskId !== normalizeTaskId(input.taskId)) return existing;
  if (existing.foreignStagedSnapshotPath) {
    restoreForeignStagedEntries(input.cwd, existing.foreignStagedEntries ?? [], existing.foreignStagedSnapshotPath);
  }
  // Git index mutations must be durable before cleanupComplete can be true.
  const index = path.resolve(input.cwd, execFileSync(resolveGitExecutable(), ['rev-parse', '--git-path', 'index'], { cwd: input.cwd, encoding: 'utf8' }).trim());
  if (existsSync(index)) syncCloseWindowPath(index);
  if (process.platform !== 'win32') syncCloseWindowPath(path.dirname(index));
  const released: CloseWindowStagedIndexLockRecord = {
    ...existing,
    status: 'released',
    releasedAt: new Date().toISOString(),
    releaseOutcome: input.outcome
  };
  try {
    unlinkSync(lockPath);
  } catch {
    persistCloseWindow(lockPath, `${JSON.stringify(released, null, 2)}\n`);
  }
  if (process.platform !== 'win32') syncCloseWindowPath(path.dirname(lockPath));
  cleanupForeignStagedSnapshot(input.cwd, existing.foreignStagedSnapshotPath);
  return released;
}

export function readCloseWindowStagedIndexLockReport(cwd: string): CloseWindowStagedIndexLockRecord | null {
  return readCloseWindowStagedIndexLock(cwd);
}

function persistCloseWindow(file: string, content: string): void { assertActiveCloseLease(); writeCloseAtomic(file, content); }

function syncCloseWindowPath(file: string): void { assertActiveCloseLease(); const fd = openSync(file, process.platform === 'win32' ? 'r+' : 'r'); try { fsyncBestEffort(fd); } finally { closeSync(fd); } }
