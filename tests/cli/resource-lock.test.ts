import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runResourceLock } from '../../packages/cli/src/commands/resource-lock/index.ts';
import { acquireLock, heartbeatLock, lockPaths, readLock, releaseLock, statusLock } from '../../packages/cli/src/commands/resource-lock/store.ts';

const storeUrl = new URL('../../packages/cli/src/commands/resource-lock/store.ts', import.meta.url).href;
const cwd = mkdtempSync(path.join(os.tmpdir(), 'atm-resource-lock-'));
const backdate = (name: string, seconds: number, patch: Record<string, unknown> = {}) => {
  const file = lockPaths(cwd, name).file;
  const record = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...record, heartbeatAt: new Date(Date.now() - seconds * 1000).toISOString(), ...patch }));
};
const evidence = (result: { evidence: unknown }) => result.evidence as Record<string, any>;

try {
  // acquire / release
  const first = acquireLock(cwd, 'a', 'actor-1', 60);
  assert.equal(first.status, 'acquired');
  assert.equal(acquireLock(cwd, 'a', 'actor-1', 60).status, 'already-held');
  assert.equal(releaseLock(cwd, 'a', 'actor-2').reason, 'owned-by-other-actor');
  assert.equal(releaseLock(cwd, 'a', 'actor-1').released, true);
  assert.equal(readLock(cwd, 'a'), null);

  // contention returns a ticket with position and estimate, never a bare refusal
  acquireLock(cwd, 'b', 'actor-1', 60);
  const busy = acquireLock(cwd, 'b', 'actor-2', 60);
  assert.equal(busy.status, 'queued');
  if (busy.status === 'queued') {
    assert.equal(busy.position, 1);
    assert.ok(busy.estimatedWaitSeconds > 0 && busy.estimatedWaitSeconds <= 60);
  }
  const third = acquireLock(cwd, 'b', 'actor-3', 60);
  assert.equal(third.status === 'queued' && third.position, 2);
  const cli = await runResourceLock(['acquire', '--name', 'b', '--actor', 'actor-3', '--cwd', cwd]);
  assert.equal(cli.ok, false);
  assert.equal(cli.messages[0].code, 'ATM_RESOURCE_LOCK_BUSY');
  assert.equal(evidence(cli).position, 2);
  // fair queue: after release the head waiter wins, not a later arrival
  releaseLock(cwd, 'b', 'actor-1');
  assert.equal(acquireLock(cwd, 'b', 'actor-3', 60).status, 'queued');
  assert.equal(acquireLock(cwd, 'b', 'actor-2', 60).status, 'acquired');
  releaseLock(cwd, 'b', 'actor-2');

  // stale TTL takeover with audit line (owner pid alive, heartbeat past TTL)
  acquireLock(cwd, 'c', 'actor-1', 5);
  backdate('c', 30);
  assert.equal(statusLock(cwd, 'c').stale, 'ttl-expired');
  const takeover = acquireLock(cwd, 'c', 'actor-2', 5);
  assert.equal(takeover.status === 'acquired' && takeover.takeover, 'ttl-expired');
  const audit = readFileSync(lockPaths(cwd, 'c').audit, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(audit.at(-1).reason, 'ttl-expired');
  assert.equal(audit.at(-1).previous.ownerActorId, 'actor-1');

  // dead-pid takeover
  const dead = spawnSync(process.execPath, ['-e', '0']);
  assert.equal(dead.status, 0);
  const deadPid = dead.pid as number;
  acquireLock(cwd, 'd', 'actor-1', 5);
  backdate('d', 30, { pid: deadPid });
  assert.equal(statusLock(cwd, 'd').stale, 'owner-pid-dead-and-heartbeat-expired');
  const deadTakeover = acquireLock(cwd, 'd', 'actor-2', 5);
  assert.equal(deadTakeover.status === 'acquired' && deadTakeover.takeover, 'owner-pid-dead-and-heartbeat-expired');
  // a dead pid alone is not stale while the heartbeat is still fresh
  acquireLock(cwd, 'd2', 'actor-1', 600);
  backdate('d2', 1, { pid: deadPid });
  assert.equal(statusLock(cwd, 'd2').stale, null);

  // heartbeat refresh
  const held = acquireLock(cwd, 'e', 'actor-1', 600);
  assert.equal(held.status, 'acquired');
  const token = held.status === 'acquired' ? held.record.token : '';
  backdate('e', 100);
  const before = readLock(cwd, 'e')!.heartbeatAt;
  assert.equal(heartbeatLock(cwd, 'e', token), true);
  assert.ok(readLock(cwd, 'e')!.heartbeatAt > before);
  assert.equal(heartbeatLock(cwd, 'e', 'wrong-token'), false);

  // run mode: success, failure cleanup, and heartbeat while the child runs
  const ok = await runResourceLock(['run', '--name', 'r', '--actor', 'actor-1', '--cwd', cwd, '--', process.execPath, '-e', '0']);
  assert.equal(ok.ok, true);
  assert.equal(readLock(cwd, 'r'), null);
  const failed = await runResourceLock(['run', '--name', 'r', '--actor', 'actor-1', '--cwd', cwd, '--', process.execPath, '-e', 'process.exit(3)']);
  assert.equal(failed.ok, false);
  assert.equal(evidence(failed).exitCode, 3);
  assert.equal(readLock(cwd, 'r'), null, 'lock released even though the command failed');
  const beating = runResourceLock(['run', '--name', 'hb', '--actor', 'actor-1', '--cwd', cwd, '--heartbeat-seconds', '0.1', '--', process.execPath, '-e', 'setTimeout(()=>{}, 700)']);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const startedAt = readLock(cwd, 'hb')!.heartbeatAt;
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.ok(readLock(cwd, 'hb')!.heartbeatAt > startedAt, 'run refreshes the heartbeat');
  await beating;
  assert.equal(readLock(cwd, 'hb'), null);

  // wait timeout returns a ticket
  acquireLock(cwd, 'w', 'actor-1', 60);
  const timedOut = await runResourceLock(['wait', '--name', 'w', '--actor', 'actor-2', '--cwd', cwd, '--timeout', '0.2', '--poll-ms', '50']);
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.messages[0].code, 'ATM_RESOURCE_LOCK_WAIT_TIMEOUT');
  assert.equal(evidence(timedOut).position, 1);
  releaseLock(cwd, 'w', 'actor-1');
  assert.equal(statusLock(cwd, 'w').held, false);

  // concurrent acquire race: exactly one process wins
  mkdirSync(lockPaths(cwd, 'race').dir, { recursive: true });
  const script = `import(${JSON.stringify(storeUrl)}).then((m) => console.log(m.acquireLock(${JSON.stringify(cwd)}, 'race', 'racer-' + process.pid, 60).status))`;
  const outputs = await Promise.all(Array.from({ length: 6 }, () => new Promise<string>((resolve) => {
    let out = '';
    const child = spawn(process.execPath, ['--strip-types', '-e', script]);
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.on('close', () => resolve(out.trim()));
  })));
  assert.equal(outputs.filter((status) => status === 'acquired').length, 1, `race outputs: ${outputs.join(',')}`);
  assert.equal(outputs.filter((status) => status === 'queued').length, 5);
  console.log('resource-lock tests passed');
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
