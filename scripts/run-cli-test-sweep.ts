import { availableParallelism } from 'node:os';
// Runs every tests/cli/*.test.ts file that is not quarantined, so tests that no
// validator lists still run in CI. A test fails the sweep when it exits non-zero,
// times out, or leaves the worktree dirty. Quarantined tests must name a reason
// and a disposition; the sweep also fails when a quarantined test starts passing
// cleanly, so the quarantine cannot silently outlive its reason.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatAtmResultLine } from './lib/atm-result-line.ts';

export interface QuarantineEntry {
  readonly test: string;
  /** `failing-on-main`: fails on main and has not been root-caused yet. */
  readonly reason: 'failing-on-main' | 'stale-assertion' | 'writes-tracked-files' | 'environment-dependent' | 'too-slow';
  readonly detail: string;
  readonly disposition: 'triage' | 'fix' | 'delete' | 'move-to-slow-profile';
}

export interface SweepConfig {
  readonly schemaId: 'atm.cliTestSweep.v1';
  readonly testDir: string;
  readonly timeoutMs: number;
  readonly concurrency: number;
  readonly quarantine: readonly QuarantineEntry[];
  /** Tests that share state with other tests; they run one at a time after the parallel batches. */
  readonly serial: ReadonlyArray<{ readonly test: string; readonly detail: string }>;
}

export interface TestResult {
  readonly test: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly dirtied: string[];
  readonly durationMs: number;
  readonly stderrTail: string;
}

export interface SweepBatchTrace {
  readonly tests: readonly string[];
  readonly execution: 'parallel' | 'serial';
  readonly attempt: 'initial' | 'retry';
  readonly durationMs: number;
  readonly dirtyRetry: boolean;
  readonly concurrency?: number;
}

export interface SweepRunOptions {
  readonly logFile?: string;
  readonly onBatch?: (trace: SweepBatchTrace) => void;
  /** Files per dirty check. Defaults to the whole set; one file when concurrency is 1. */
  readonly checkpointSize?: number;
}

// 'stale-source-digest' is distinct from 'stale-assertion': the test's own
// expectations still hold, and what has drifted is a report's recorded binding
// to a source that was refreshed without recompiling it. The two send a reader
// to different places -- one to the test, one to whoever owns the report chain.
const REASONS = new Set(['failing-on-main', 'stale-assertion', 'stale-source-digest', 'writes-tracked-files', 'environment-dependent', 'too-slow']);
const DISPOSITIONS = new Set(['triage', 'fix', 'delete', 'move-to-slow-profile']);

export function validateConfig(config: SweepConfig, available: readonly string[]): string[] {
  const errors: string[] = [];
  if (config.schemaId !== 'atm.cliTestSweep.v1') errors.push('schemaId must be atm.cliTestSweep.v1');
  if (!(config.timeoutMs > 0) || !Number.isSafeInteger(config.concurrency) || config.concurrency < 1) errors.push('timeoutMs and concurrency must be positive');
  const seen = new Set<string>();
  for (const entry of config.quarantine) {
    if (seen.has(entry.test)) errors.push(`duplicate quarantine entry ${entry.test}`);
    seen.add(entry.test);
    if (!available.includes(entry.test)) errors.push(`quarantined test ${entry.test} does not exist`);
    if (!REASONS.has(entry.reason)) errors.push(`quarantined test ${entry.test} has unknown reason ${entry.reason}`);
    if (!DISPOSITIONS.has(entry.disposition)) errors.push(`quarantined test ${entry.test} has unknown disposition ${entry.disposition}`);
    if (typeof entry.detail !== 'string' || entry.detail.trim().length === 0) errors.push(`quarantined test ${entry.test} needs a detail`);
  }
  for (const entry of config.serial ?? []) {
    if (!available.includes(entry.test)) errors.push(`serial test ${entry.test} does not exist`);
    if (seen.has(entry.test)) errors.push(`test ${entry.test} is both quarantined and serial`);
    if (typeof entry.detail !== 'string' || entry.detail.trim().length === 0) errors.push(`serial test ${entry.test} needs a detail`);
  }
  return errors;
}

export interface ShardSpec { readonly index: number; readonly total: number }

/** Parses `i/n` (1-based). Returns an error string for anything else; never guesses. */
export function parseShardSpec(value: string): ShardSpec | string {
  const match = /^(\d+)\/(\d+)$/.exec(value);
  if (!match) return `--shard must look like i/n (for example 1/4), got "${value}"`;
  const index = Number(match[1]);
  const total = Number(match[2]);
  if (!(total >= 1) || !(index >= 1) || index > total) return `--shard ${value} is out of range: need 1 <= i <= n`;
  return { index, total };
}

/**
 * Splits the already-quarantine-filtered, sorted test list into one shard.
 * - Parallel tests are dealt round-robin by position in the sorted list, so the
 *   shards are disjoint and their union is the whole parallel set.
 * - Serial tests share state, so they all stay together in shard 1 and keep
 *   running one at a time after that shard's parallel batches.
 * - Quarantine is filtered by the caller before sharding, identically in every shard.
 */
export function selectShard(selected: readonly string[], serial: ReadonlySet<string>, shard: ShardSpec): { parallel: string[]; serial: string[] } {
  const sorted = [...selected].sort();
  const parallel = sorted.filter((test) => !serial.has(test)).filter((_, position) => position % shard.total === shard.index - 1);
  return { parallel, serial: shard.index === 1 ? sorted.filter((test) => serial.has(test)) : [] };
}

/** A failure is anything other than a clean exit that leaves the worktree unchanged. */
export function isClean(result: TestResult): boolean {
  return result.exitCode === 0 && !result.timedOut && result.dirtied.length === 0;
}

function worktreeState(root: string): Set<string> {
  const out = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root, encoding: 'utf8' });
  if (out.error || out.status !== 0) throw new Error('Cannot verify clean sweep worktree: ' + (out.error?.message ?? out.stderr));
  return new Set(out.stdout.split('\n').filter(Boolean));
}

function preserveBatchChanges(root: string): void {
  const result = spawnSync('git', ['stash', 'push', '--include-untracked', '--quiet'], { cwd: root, encoding: 'utf8' });
  if (result.error || result.status !== 0) throw new Error('Sweep recovery failed; changes preserved in place: ' + (result.error?.message ?? result.stderr));
  // Keep the recovery stash: never drop a stash that might include a concurrent
  // writer's changes, or an older user stash when creation failed.
}

function terminateTestTree(child: ReturnType<typeof spawn>): void {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    const killed = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 });
    if (killed.status === 0) return;
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); return; } catch { /* child already exited */ }
  }
  child.kill('SIGKILL');
}

// The stdin-pathspec preflight scans every git process on the host, so a
// parallel sibling's own `git add` would fail an unrelated test's commit.
const sweepChildEnv = { ...process.env, ATM_GIT_STDIN_PATHSPEC_PREFLIGHT: '0' };

function runOne(root: string, testDir: string, test: string, timeoutMs: number, logFile?: string): Promise<Omit<TestResult, 'dirtied'>> {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, ['--strip-types', path.join(testDir, test)], { cwd: root, env: sweepChildEnv, detached: process.platform !== 'win32', stdio: ['ignore', logFile ? 'pipe' : 'ignore', 'pipe'] });
    if (logFile) {
      appendFileSync(logFile, `\n[test] ${test}\n`);
      child.stdout?.on('data', (chunk) => appendFileSync(logFile, chunk));
      child.stderr?.on('data', (chunk) => appendFileSync(logFile, chunk));
    }
    let stderr = '';
    child.stderr!.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; terminateTestTree(child); }, timeoutMs);
    child.on('error', (error) => { stderr += `\n${error.message}`; });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ test, exitCode: code, timedOut, durationMs: Date.now() - started, stderrTail: stderr.slice(-600) });
    });
  });
}

/** Keep I/O overlap bounded by both declared capacity and available CPUs. */
export function resolveSweepConcurrency(requested: number, cpus = availableParallelism()): number {
  return Math.max(1, Math.min(requested, Math.max(1, cpus) * 2));
}

async function runPool<T, R>(items: readonly T[], concurrency: number, action: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failure: unknown;
  let failed = false;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!failed && next < items.length) {
      const index = next++;
      try { results[index] = await action(items[index]); }
      catch (error) { failed = true; failure = error; }
    }
  }));
  if (failed) throw failure;
  return results;
}

export async function runSweep(root: string, config: SweepConfig, only?: readonly string[], options: SweepRunOptions = {}, attempt: SweepBatchTrace['attempt'] = 'initial'): Promise<TestResult[]> {
  const testDir = path.join(root, config.testDir);
  const tests = only ?? readdirSync(testDir).filter((name) => name.endsWith('.test.ts')).sort();
  const results: TestResult[] = [];
  const concurrency = resolveSweepConcurrency(config.concurrency);
  // One pool over the whole set, so no slot waits on a group boundary. Only a
  // dirty run falls back to bounded groups to narrow attribution and retries;
  // all workers drain before preserving writes or retrying.
  const attributionSize = concurrency * 8;
  const checkpointSize = concurrency === 1 ? 1 : options.checkpointSize ?? Math.max(1, tests.length);
  for (let index = 0; index < tests.length; index += checkpointSize) {
    const batch = tests.slice(index, index + checkpointSize);
    const before = worktreeState(root);
    if (attempt === 'initial' && before.size > 0) {
      throw new Error('CLI sweep requires a clean dedicated worktree; existing WIP is preserved. Use an isolated test checkout.');
    }
    const batchStarted = Date.now();
    const outcomes = await runPool(batch, concurrency, (test) => runOne(root, testDir, test, config.timeoutMs, options.logFile));
    const added = [...worktreeState(root)].filter((line) => !before.has(line));
    const dirtyRetry = added.length > 0 && batch.length > 1;
    options.onBatch?.({
      tests: batch,
      execution: batch.length === 1 ? 'serial' : 'parallel',
      attempt,
      durationMs: Date.now() - batchStarted,
      dirtyRetry,
      concurrency: Math.min(concurrency, batch.length),
    });
    if (added.length === 0 || batch.length === 1) {
      for (const outcome of outcomes) results.push({ ...outcome, dirtied: batch.length === 1 ? added : [] });
      // Preserve the writer's evidence and result; do not let the next batch's
      // admission error replace the known failure or stash concurrent work.
      if (added.length > 0) break;
      continue;
    }
    preserveBatchChanges(root);
    if (batch.length > attributionSize) {
      results.push(...await runSweep(root, config, batch, { ...options, checkpointSize: attributionSize }, 'retry'));
      continue;
    }
    for (const test of batch) {
      const [single] = await runSweep(root, config, [test], options, 'retry');
      results.push(single);
      if (single.dirtied.length) {
        preserveBatchChanges(root);
      }
    }
  }
  return results;
}

async function main(logFile?: string): Promise<void> {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const configPath = path.join(root, 'scripts/cli-test-sweep.config.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8')) as SweepConfig;
  const available = readdirSync(path.join(root, config.testDir)).filter((name) => name.endsWith('.test.ts'));
  const configErrors = validateConfig(config, available);
  if (configErrors.length) {
    console.error(JSON.stringify({ ok: false, configErrors }, null, 2));
    process.exitCode = 1;
    return;
  }
  // Writes made by tests are discarded between batches, so a dirty worktree would lose work.
  const initialDirtyPaths = [...worktreeState(root)].sort();
  if (initialDirtyPaths.length > 0) {
    console.error([
      'the CLI test sweep needs a clean worktree: it attributes and discards the writes tests make',
      'Initial dirty paths:',
      ...initialDirtyPaths.map((entry) => `  ${entry}`),
    ].join('\n'));
    process.exitCode = 1;
    return;
  }
  const shardIndex = process.argv.indexOf('--shard');
  let shard: ShardSpec | undefined;
  if (shardIndex >= 0) {
    const parsed = parseShardSpec(process.argv[shardIndex + 1] ?? '');
    if (typeof parsed === 'string') { console.error(parsed); process.exitCode = 1; return; }
    shard = parsed;
  }
  const quarantined = new Set(config.quarantine.map((entry) => entry.test));
  const includeQuarantine = process.argv.includes('--check-quarantine');
  const batches: SweepBatchTrace[] = [];
  const recordBatch = (trace: SweepBatchTrace) => {
    batches.push(trace);
    console.error(`[cli-sweep] ${trace.attempt} checkpoint: ${trace.tests.length} files, ${trace.durationMs}ms, workers=${trace.concurrency ?? 1}, dirty-retry=${trace.dirtyRetry}`);
  };
  const startedAt = Date.now();
  const selected = available.filter((test) => includeQuarantine ? quarantined.has(test) : !quarantined.has(test)).sort();
  const serial = new Set((config.serial ?? []).map((entry) => entry.test));
  const plan = shard ? selectShard(selected, serial, shard) : { parallel: selected.filter((test) => !serial.has(test)), serial: selected.filter((test) => serial.has(test)) };
  // The quarantine-passes check is global, not per test, so it runs once, in shard 1.
  const planned = includeQuarantine && shard && shard.index !== 1 ? { parallel: [], serial: [] } : plan;
  const results = await runSweep(root, config, planned.parallel, { logFile, onBatch: recordBatch });
  if (worktreeState(root).size === 0) {
    results.push(...await runSweep(root, { ...config, concurrency: 1 }, planned.serial, { logFile, onBatch: recordBatch }));
  }
  const completedTests = new Set(results.map((result) => result.test));
  const skippedTests = [...planned.parallel, ...planned.serial].filter((test) => !completedTests.has(test));
  const failures = results.filter((result) => includeQuarantine ? isClean(result) : !isClean(result));
  sweepFailures = [...failures.map((result) => result.test), ...skippedTests].slice(0, 3);
  const slowTests = [...results]
    .sort((left, right) => right.durationMs - left.durationMs || left.test.localeCompare(right.test))
    .slice(0, 20)
    .map(({ test, durationMs, exitCode, timedOut, dirtied }) => ({ test, durationMs, exitCode, timedOut, dirtied }));
  const slowBatches = [...batches]
    .sort((left, right) => right.durationMs - left.durationMs)
    .slice(0, 20);
  const summary = {
    ok: failures.length === 0 && skippedTests.length === 0,
    mode: includeQuarantine ? 'check-quarantine' : 'sweep',
    shard: shard ? `${shard.index}/${shard.total}` : null,
    ran: results.length,
    skippedTests,
    quarantined: quarantined.size,
    totalDurationMs: results.reduce((sum, result) => sum + result.durationMs, 0),
    wallClockDurationMs: Date.now() - startedAt,
    timing: {
      parallelBatches: batches.filter((batch) => batch.execution === 'parallel').length,
      serialBatches: batches.filter((batch) => batch.execution === 'serial').length,
      dirtyRetryBatches: batches.filter((batch) => batch.dirtyRetry).length,
      initialBatches: batches.filter((batch) => batch.attempt === 'initial').length,
      retryBatches: batches.filter((batch) => batch.attempt === 'retry').length,
      slowTests,
      slowBatches,
    },
    failures: failures.map((result) => includeQuarantine
      ? { test: result.test, problem: 'quarantined test now passes cleanly; remove it from the quarantine' }
      : { test: result.test, exitCode: result.exitCode, timedOut: result.timedOut, dirtied: result.dirtied, stderrTail: result.stderrTail }),
  };
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = summary.ok ? 0 : 1;
}

let sweepFailures: string[] = [];

async function runMain(): Promise<void> {
  const index = process.argv.indexOf('--log-file');
  const logFile = index >= 0 ? process.argv[index + 1] : process.env.ATM_SWEEP_LOG_FILE;
  if (!logFile) return main();
  const originalLog = console.log;
  const originalError = console.error;
  let hint = '';
  try {
    mkdirSync(path.dirname(logFile), { recursive: true });
    const writeLog = (...values: unknown[]) => appendFileSync(logFile, `${values.join(' ')}\n`);
    console.log = writeLog;
    console.error = (...values: unknown[]) => { hint = values.join(' '); writeLog(...values); };
    await main(logFile);
  } catch (error) {
    process.exitCode = 1;
    hint = (error as Error).message;
    try { appendFileSync(logFile, `${hint}\n`); } catch {}
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
  const ok = !process.exitCode;
  console.log(formatAtmResultLine({ step: 'sweep', status: ok ? 'ok' : 'fail', code: ok ? 'SWEEP_OK' : 'SWEEP_FAILED', log: logFile, hint: ok ? '' : `${sweepFailures.join(', ') || hint}; see log` }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runMain();
