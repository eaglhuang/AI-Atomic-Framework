import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  TASK_INDEX_CACHE_RELATIVE_PATH,
  readTaskIndexWithFingerprintCache,
} from '../../packages/cli/src/commands/framework-development/closure-packet-schema/task-index-fingerprint-cache.ts';

function makeRoot(): string {
  return mkdtempSync(path.join(os.tmpdir(), 'task-index-cache-'));
}

function writeTask(root: string, relativePath: string, body: string): string {
  const absolutePath = path.join(root, relativePath);
  mkdirSync(path.dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, body, 'utf8');
  return absolutePath;
}

function countingParse(root: string) {
  const calls: string[] = [];
  const parse = (absolutePath: string) => {
    calls.push(absolutePath);
    return { relativePath: path.relative(root, absolutePath).split(path.sep).join('/'), text: readFileSync(absolutePath, 'utf8') };
  };
  return { calls, parse };
}

test('unchanged .task.md files reuse the cached index without re-parsing', () => {
  const root = makeRoot();
  try {
    const a = writeTask(root, 'tasks/TASK-A.task.md', 'status: open\n');
    const b = writeTask(root, 'tasks/TASK-B.task.md', 'status: done\n');
    const first = countingParse(root);
    const firstRun = readTaskIndexWithFingerprintCache({ root, absolutePaths: [a, b], parse: first.parse });
    assert.equal(firstRun.cacheHit, false);
    assert.equal(first.calls.length, 2);

    const second = countingParse(root);
    const secondRun = readTaskIndexWithFingerprintCache({ root, absolutePaths: [a, b], parse: second.parse });
    assert.equal(secondRun.cacheHit, true);
    assert.equal(second.calls.length, 0);
    assert.deepEqual(secondRun.items, firstRun.items);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('changing one .task.md file forces a full re-scan with fresh content', () => {
  const root = makeRoot();
  try {
    const a = writeTask(root, 'tasks/TASK-A.task.md', 'status: open\n');
    const b = writeTask(root, 'tasks/TASK-B.task.md', 'status: done\n');
    readTaskIndexWithFingerprintCache({ root, absolutePaths: [a, b], parse: countingParse(root).parse });

    // Different size so the fingerprint changes even if mtime granularity is coarse.
    writeTask(root, 'tasks/TASK-B.task.md', 'status: open (edited, longer body)\n');
    const scan = countingParse(root);
    const run = readTaskIndexWithFingerprintCache({ root, absolutePaths: [a, b], parse: scan.parse });
    assert.equal(run.cacheHit, false);
    assert.equal(scan.calls.length, 2);
    const edited = run.items.find((item) => item.relativePath === 'tasks/TASK-B.task.md');
    assert.equal(edited?.text, 'status: open (edited, longer body)\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('adding a new .task.md file forces a full re-scan', () => {
  const root = makeRoot();
  try {
    const a = writeTask(root, 'tasks/TASK-A.task.md', 'status: open\n');
    readTaskIndexWithFingerprintCache({ root, absolutePaths: [a], parse: countingParse(root).parse });

    const c = writeTask(root, 'tasks/TASK-C.task.md', 'status: open\n');
    const scan = countingParse(root);
    const run = readTaskIndexWithFingerprintCache({ root, absolutePaths: [a, c], parse: scan.parse });
    assert.equal(run.cacheHit, false);
    assert.equal(run.items.length, 2);
    assert.equal(scan.calls.length, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('lock file content never affects the index cache and is not stored in it', () => {
  const root = makeRoot();
  try {
    const a = writeTask(root, 'tasks/TASK-A.task.md', 'status: open\n');
    const lockPath = path.join(root, '.atm/runtime/locks/TASK-A.lock.json');
    mkdirSync(path.dirname(lockPath), { recursive: true });
    writeFileSync(lockPath, '{"owner":"alpha"}', 'utf8');

    const first = readTaskIndexWithFingerprintCache({ root, absolutePaths: [a], parse: countingParse(root).parse });
    assert.equal(first.cacheHit, false);

    // Change only the lock. The index stays valid because the cache key covers task files only.
    writeFileSync(lockPath, '{"owner":"beta","expiresAt":"2000-01-01T00:00:00Z"}', 'utf8');
    const scan = countingParse(root);
    const second = readTaskIndexWithFingerprintCache({ root, absolutePaths: [a], parse: scan.parse });
    assert.equal(second.cacheHit, true);
    assert.equal(scan.calls.length, 0);

    const stored = readFileSync(path.join(root, TASK_INDEX_CACHE_RELATIVE_PATH), 'utf8');
    assert.equal(stored.includes('alpha'), false);
    assert.equal(stored.includes('beta'), false);
    assert.equal(stored.includes('owner'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('an uncomputable fingerprint falls back to a full scan and writes no cache', () => {
  const root = makeRoot();
  try {
    const a = writeTask(root, 'tasks/TASK-A.task.md', 'status: open\n');
    const missing = path.join(root, 'tasks/MISSING.task.md');
    const seen: string[] = [];
    const run = readTaskIndexWithFingerprintCache({
      root,
      absolutePaths: [a, missing],
      parse: (absolutePath) => {
        seen.push(absolutePath);
        return absolutePath;
      },
    });
    assert.equal(run.fingerprint, null);
    assert.equal(run.cacheHit, false);
    assert.equal(seen.length, 2);
    assert.equal(existsSync(path.join(root, TASK_INDEX_CACHE_RELATIVE_PATH)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
