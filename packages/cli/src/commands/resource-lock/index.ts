import { spawn } from 'node:child_process';
import path from 'node:path';
import { CliError, makeResult, message } from '../shared.ts';
import { DEFAULT_TTL_SECONDS, acquireLock, heartbeatLock, releaseLock, statusLock, type AcquireOutcome } from './store.ts';

const ACTIONS = ['acquire', 'release', 'status', 'wait', 'run'];
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type Parsed = { cwd: string; action: string; name: string; actor: string; ttl: number; timeout: number; pollMs: number; heartbeatMs: number; force: boolean; command: string[] };

function num(value: string | undefined, flag: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new CliError('ATM_CLI_USAGE', `resource-lock requires a non-negative number for ${flag}`, { exitCode: 2 });
  return parsed;
}

function parseArgs(argv: string[]): Parsed {
  const state: Parsed = { cwd: process.cwd(), action: '', name: '', actor: process.env.ATM_ACTOR_ID ?? 'atm-agent', ttl: DEFAULT_TTL_SECONDS, timeout: 0, pollMs: 1000, heartbeatMs: 30_000, force: false, command: [] };
  const valued: Record<string, (value: string) => void> = {
    '--cwd': (v) => { state.cwd = path.resolve(v); }, '--name': (v) => { state.name = v; }, '--actor': (v) => { state.actor = v; },
    '--ttl-seconds': (v) => { state.ttl = num(v, '--ttl-seconds'); }, '--timeout': (v) => { state.timeout = num(v, '--timeout'); },
    '--poll-ms': (v) => { state.pollMs = num(v, '--poll-ms'); }, '--heartbeat-seconds': (v) => { state.heartbeatMs = num(v, '--heartbeat-seconds') * 1000; }
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') { state.command = argv.slice(index + 1); break; }
    if (arg === '--json' || arg === '--pretty') continue;
    if (arg === '--force') { state.force = true; continue; }
    if (valued[arg]) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) throw new CliError('ATM_CLI_USAGE', `resource-lock requires a value for ${arg}`, { exitCode: 2 });
      valued[arg](value); index += 1; continue;
    }
    if (arg.startsWith('--')) throw new CliError('ATM_CLI_USAGE', `resource-lock does not support option ${arg}`, { exitCode: 2 });
    if (state.action) throw new CliError('ATM_CLI_USAGE', 'resource-lock accepts only one action', { exitCode: 2 });
    state.action = arg;
  }
  if (!ACTIONS.includes(state.action)) throw new CliError('ATM_CLI_USAGE', `resource-lock supports: ${ACTIONS.join(', ')}`, { exitCode: 2 });
  if (!state.name) throw new CliError('ATM_CLI_USAGE', 'resource-lock requires --name <lock>', { exitCode: 2 });
  if (state.action === 'run' && state.command.length === 0) throw new CliError('ATM_CLI_USAGE', 'resource-lock run requires -- <command>', { exitCode: 2 });
  return state;
}

function queuedResult(parsed: Parsed, outcome: Extract<AcquireOutcome, { status: 'queued' }>, code: string, text: string) {
  return makeResult({
    ok: false, command: 'resource-lock', cwd: parsed.cwd,
    messages: [message('warning', code, text, { name: parsed.name, position: outcome.position, estimatedWaitSeconds: outcome.estimatedWaitSeconds })],
    evidence: { action: parsed.action, status: 'queued', ticket: outcome.ticket, position: outcome.position, estimatedWaitSecondsUpperBound: outcome.estimatedWaitSeconds, owner: outcome.owner, retryCommand: `node atm.mjs resource-lock wait --name ${parsed.name} --actor ${parsed.actor} --timeout 600 --json` }
  });
}

/** Polls until acquired or the timeout elapses; the final queued outcome is the caller's ticket. */
async function acquireWithin(parsed: Parsed): Promise<AcquireOutcome> {
  const deadline = Date.now() + parsed.timeout * 1000;
  for (;;) {
    const outcome = acquireLock(parsed.cwd, parsed.name, parsed.actor, parsed.ttl);
    if (outcome.status !== 'queued' || Date.now() >= deadline) return outcome;
    await sleep(Math.min(parsed.pollMs, Math.max(1, deadline - Date.now())));
  }
}

function acquiredMessages(parsed: Parsed, outcome: Extract<AcquireOutcome, { status: 'acquired' | 'already-held' }>) {
  const messages = [message('info', 'ATM_RESOURCE_LOCK_ACQUIRED', outcome.status === 'already-held' ? 'Resource lock already held by this actor.' : 'Resource lock acquired.', { name: parsed.name, actor: parsed.actor })];
  if (outcome.takeover) messages.push(message('warning', 'ATM_RESOURCE_LOCK_STALE_TAKEOVER', 'A stale resource lock was taken over; see stale-takeover.jsonl.', { name: parsed.name, reason: outcome.takeover }));
  return messages;
}

async function runWrapped(parsed: Parsed, token: string) {
  const heartbeat = setInterval(() => { heartbeatLock(parsed.cwd, parsed.name, token); }, parsed.heartbeatMs);
  // Windows needs a shell to resolve npm.cmd-style shims; quote tokens so paths with spaces survive.
  const quote = (token: string) => (/[s"]/.test(token) ? `"${token.replace(/"/g, '\\"')}"` : token);
  const child = process.platform === 'win32'
    ? spawn(parsed.command.map(quote).join(' '), { cwd: parsed.cwd, stdio: 'inherit', shell: true })
    : spawn(parsed.command[0], parsed.command.slice(1), { cwd: parsed.cwd, stdio: 'inherit' });
  const forward = (signal: NodeJS.Signals) => () => { child.kill(signal); };
  const handlers = (['SIGINT', 'SIGTERM'] as const).map((signal) => [signal, forward(signal)] as const);
  for (const [signal, handler] of handlers) process.on(signal, handler);
  try {
    return await new Promise<{ code: number | null; signal: string | null; error?: string }>((resolve) => {
      child.on('error', (error) => resolve({ code: null, signal: null, error: error.message }));
      child.on('close', (code, signal) => resolve({ code, signal }));
    });
  } finally {
    clearInterval(heartbeat);
    for (const [signal, handler] of handlers) process.off(signal, handler);
    releaseLock(parsed.cwd, parsed.name, parsed.actor, { token });
  }
}

export async function runResourceLock(argv: string[]) {
  const parsed = parseArgs(argv);
  const base = { command: 'resource-lock', cwd: parsed.cwd };
  if (parsed.action === 'status') {
    const status = statusLock(parsed.cwd, parsed.name);
    return makeResult({ ok: true, ...base, messages: [message('info', 'ATM_RESOURCE_LOCK_STATUS', status.held ? 'Resource lock is held.' : 'Resource lock is free.', { name: status.name, held: status.held })], evidence: { action: 'status', ...status } });
  }
  if (parsed.action === 'release') {
    const result = releaseLock(parsed.cwd, parsed.name, parsed.actor, { force: parsed.force });
    const ok = result.released || result.reason === 'not-held';
    return makeResult({ ok, ...base, messages: [message(ok ? 'info' : 'warning', ok ? 'ATM_RESOURCE_LOCK_RELEASED' : 'ATM_RESOURCE_LOCK_NOT_OWNER', ok ? 'Resource lock released.' : 'Resource lock is owned by another actor; use --force only with owner approval.', { name: parsed.name, reason: result.reason })], evidence: { action: 'release', ...result } });
  }
  if (parsed.action === 'wait') {
    const deadline = Date.now() + parsed.timeout * 1000;
    for (;;) {
      const status = statusLock(parsed.cwd, parsed.name);
      if (!status.held) return makeResult({ ok: true, ...base, messages: [message('info', 'ATM_RESOURCE_LOCK_FREE', 'Resource lock is free.', { name: status.name })], evidence: { action: 'wait', status: 'free', queue: status.queue } });
      if (Date.now() >= deadline) break;
      await sleep(Math.min(parsed.pollMs, Math.max(1, deadline - Date.now())));
    }
    const probe = acquireLock(parsed.cwd, parsed.name, parsed.actor, parsed.ttl);
    if (probe.status === 'queued') return queuedResult(parsed, probe, 'ATM_RESOURCE_LOCK_WAIT_TIMEOUT', 'Wait timed out; the returned ticket keeps your queue position for a short while.');
    releaseLock(parsed.cwd, parsed.name, parsed.actor, { token: probe.record.token });
    return makeResult({ ok: true, ...base, messages: [message('info', 'ATM_RESOURCE_LOCK_FREE', 'Resource lock is free.', { name: parsed.name })], evidence: { action: 'wait', status: 'free' } });
  }
  const outcome = await acquireWithin(parsed);
  if (outcome.status === 'queued') return queuedResult(parsed, outcome, 'ATM_RESOURCE_LOCK_BUSY', 'Resource lock is busy; a queue ticket was recorded.');
  const messages = acquiredMessages(parsed, outcome);
  if (parsed.action === 'acquire') return makeResult({ ok: true, ...base, messages, evidence: { action: 'acquire', status: outcome.status, record: outcome.record, takeover: outcome.takeover } });
  const result = await runWrapped(parsed, outcome.record.token);
  const exitCode = result.code ?? (result.signal ? 1 : 127);
  return makeResult({
    ok: exitCode === 0, ...base,
    messages: [...messages, message(exitCode === 0 ? 'info' : 'error', exitCode === 0 ? 'ATM_RESOURCE_LOCK_RUN_COMPLETE' : 'ATM_RESOURCE_LOCK_RUN_FAILED', exitCode === 0 ? 'Wrapped command finished and the lock was released.' : 'Wrapped command failed; the lock was released.', { name: parsed.name, exitCode, signal: result.signal, error: result.error ?? null })],
    evidence: { action: 'run', command: parsed.command, exitCode, signal: result.signal, released: true }
  });
}
