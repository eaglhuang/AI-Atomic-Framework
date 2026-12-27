import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inferFrameworkTargetRepoFromTasks } from '../../packages/cli/src/commands/framework-development/closure-packet-schema/implementation.ts';
import { concurrentReadThreshold, readFilesConcurrently } from '../../packages/cli/src/commands/framework-development/read-files-concurrently.ts';
import { ledgerMatchCachePath, taskScanCachePath } from '../../packages/cli/src/commands/framework-development/task-scan-cache.ts';
import { readActiveTaskDirectionLocks, withPreToolLockSnapshot } from '../../packages/cli/src/commands/task-direction/active-locks.ts';

// A cold index is filled from a batch read; it must answer exactly like one-by-one reads.

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const count = concurrentReadThreshold * 2;
const root = mkdtempSync(path.join(os.tmpdir(), 'atm-index-cold-'));
const framework = mkdtempSync(path.join(os.tmpdir(), 'atm-index-framework-'));

const id = (index: number) => `TASK-I-${String(index).padStart(5, '0')}`;
const tasks = path.join(root, '.atm', 'history', 'tasks');
const ledger = (index: number) => path.join(tasks, `${id(index)}.json`);
const locked = (index: number, actorId: string) => {
  const now = new Date().toISOString();
  writeFileSync(ledger(index), JSON.stringify({ workItemId: id(index), status: 'running',
    claim: { actorId, leaseId: 'l', claimedAt: now, heartbeatAt: now, ttlSeconds: 3600, files: ['src/a.ts'], state: 'active' },
    taskDirectionLock: { schemaId: 'atm.taskDirectionLock.v1', specVersion: '0.1.0', taskId: id(index), actorId, allowedFiles: ['src/a.ts'], planningReadOnlyPaths: [], planningMirrorPaths: [], allowPlanningMirror: false, status: 'active', createdAt: now } }));
};
const holders = () => readActiveTaskDirectionLocks(root).map((lock) => lock.actorId).sort();
const indexed = () => withPreToolLockSnapshot(holders);
const found = () => inferFrameworkTargetRepoFromTasks(root)?.taskId ?? null;
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

function writers(total: number): Promise<number[]> {
  const load = (file: string) => JSON.stringify(pathToFileURL(path.join(repoRoot, 'packages/cli/src/commands', file)).href);
  const script = `const scan = await import(${load('framework-development/closure-packet-schema/implementation.ts')});
const locks = await import(${load('task-direction/active-locks.ts')});
const root = ${JSON.stringify(root)};
for (let i = 0; i < 3; i += 1) {
  scan.inferFrameworkTargetRepoFromTasks(root);
  locks.withPreToolLockSnapshot(() => locks.readActiveTaskDirectionLocks(root));
}`;
  return Promise.all(Array.from({ length: total }, () => new Promise<number>((resolve) => {
    spawn(process.execPath, ['--strip-types', '--no-warnings', '--input-type=module', '-e', script], { cwd: repoRoot, stdio: 'inherit' })
      .on('close', (code) => resolve(code ?? -1));
  })));
}

try {
  mkdirSync(path.join(framework, 'packages', 'cli', 'src'), { recursive: true });
  mkdirSync(path.join(framework, 'packages', 'core'), { recursive: true });
  writeFileSync(path.join(framework, 'package.json'), JSON.stringify({ name: 'ai-atomic-framework' }));
  writeFileSync(path.join(framework, 'atomic-registry.json'), '{}');
  writeFileSync(path.join(framework, 'packages', 'core', 'package.json'), JSON.stringify({ name: '@ai-atomic-framework/core' }));
  writeFileSync(path.join(framework, 'packages', 'cli', 'package.json'), JSON.stringify({ name: '@ai-atomic-framework/cli' }));
  mkdirSync(tasks, { recursive: true });
  mkdirSync(path.join(root, '.atm', 'runtime'), { recursive: true });
  for (let index = 0; index < count; index += 1) writeFileSync(ledger(index), JSON.stringify({ workItemId: id(index), status: 'planned', target_repo: 'no-such-repo' }));

  const files = Array.from({ length: count }, (_, index) => ledger(index));
  const batch = readFilesConcurrently([...files, path.join(tasks, 'missing.json')]);
  assert.equal(batch.size, count, 'an unreadable file is left to the caller');
  for (const file of files) assert.equal(batch.get(file), readFileSync(file, 'utf8'));

  writeFileSync(ledger(7), JSON.stringify({ workItemId: id(7), status: 'open', target_repo: framework }));
  locked(9, 'actor-a');
  assert.equal(found(), id(7), 'a cold scan over a batch read finds the target');
  assert.ok(existsSync(path.join(root, taskScanCachePath)));

  // A task command reads the whole ledger, so it leaves the lock index behind.
  const lockCache = path.join(root, ledgerMatchCachePath);
  assert.ok(!existsSync(lockCache));
  assert.deepEqual(holders(), ['actor-a']);
  assert.ok(existsSync(lockCache), 'a task command builds the missing index');
  assert.deepEqual(indexed(), ['actor-a']);
  locked(11, 'actor-b');
  assert.deepEqual(indexed(), ['actor-a', 'actor-b'], 'an edit made outside the CLI is detected');

  for (const damaged of ['', 'not a cache', readFileSync(lockCache, 'utf8').slice(0, 200)]) {
    writeFileSync(lockCache, damaged);
    assert.deepEqual(indexed(), ['actor-a', 'actor-b'], 'a damaged or half-written index means a full read');
  }

  // A failing index write must not fail the read it rides on.
  rmSync(lockCache);
  mkdirSync(lockCache);
  assert.deepEqual(holders(), ['actor-a', 'actor-b']);
  assert.deepEqual(indexed(), ['actor-a', 'actor-b']);
  rmSync(lockCache, { recursive: true });

  rmSync(path.join(root, taskScanCachePath));
  assert.deepEqual(await writers(4), [0, 0, 0, 0]);
  for (const cache of [taskScanCachePath, ledgerMatchCachePath]) {
    const [checksum, body] = readFileSync(path.join(root, cache), 'utf8').split('\n', 2);
    assert.equal(checksum, digest(body), 'concurrent writers leave one whole index');
  }
  assert.deepEqual(readdirSync(path.dirname(lockCache)).filter((name) => name.endsWith('.tmp')), []);
  assert.equal(found(), id(7));
  assert.deepEqual(indexed(), ['actor-a', 'actor-b']);
  console.log('ok a cold index from a batch read answers like a full read, also under damage and concurrent writers');
} finally {
  rmSync(root, { recursive: true, force: true });
  rmSync(framework, { recursive: true, force: true });
}
