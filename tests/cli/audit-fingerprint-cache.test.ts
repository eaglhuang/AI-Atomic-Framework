import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

import { runTasksAuditWithFingerprintCache } from '../../packages/cli/src/commands/tasks/audit-fingerprint-cache.ts';

// The tasks audit result is reused only when every fingerprint input is unchanged.
// The audit itself is replaced by a counting stub, so only the cache decision is tested.
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'atm-audit-fp-cache-'));
const write = (relativePath: string, text: string) => {
  mkdirSync(path.dirname(path.join(tempRoot, relativePath)), { recursive: true });
  writeFileSync(path.join(tempRoot, relativePath), text, 'utf8');
};
const git = (...args: string[]) =>
  execFileSync('git', ['-C', tempRoot, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

let runs = 0;
let outcome = { ok: true, marker: 'pass' };
const audit = () => {
  runs += 1;
  return { ...outcome, runs };
};
const runCached = (options: { staged?: boolean; changedFiles?: readonly string[] } = {}) =>
  runTasksAuditWithFingerprintCache(tempRoot, options, audit);

try {
  git('init', '-q');
  write('.atm/history/tasks/TASK-A.json', '{"workItemId":"TASK-A","status":"open"}\n');
  write('tasks/TASK-B.task.md', '# TASK-B\nstatus: open\n');
  write('.atm/history/evidence/TASK-A.json', '{"evidence":"v1"}\n');
  write('.atm/runtime/locks/agent-one.lock.json', '{"owner":"one"}\n');
  write('docs/governance/tasks-audit-warning-baseline.json', '{"acknowledgedFindings":[]}\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'fixture');

  // First run is a full run, the unchanged second run is a cache hit.
  const first = runCached();
  assert.equal(runs, 1);
  const second = runCached();
  assert.equal(runs, 1, 'unchanged inputs must reuse the cached result');
  assert.deepEqual(second, first);

  // Changing one task card forces a rerun.
  write('tasks/TASK-B.task.md', '# TASK-B\nstatus: closed\n');
  runCached();
  assert.equal(runs, 2, 'card change must rerun');
  runCached();
  assert.equal(runs, 2);

  // Changing one evidence file forces a rerun.
  write('.atm/history/evidence/TASK-A.json', '{"evidence":"version-two-longer"}\n');
  runCached();
  assert.equal(runs, 3, 'evidence change must rerun');
  runCached();
  assert.equal(runs, 3);

  // Changing lock content forces a rerun.
  write('.atm/runtime/locks/agent-one.lock.json', '{"owner":"two"}\n');
  runCached();
  assert.equal(runs, 4, 'lock content change must rerun');
  runCached();
  assert.equal(runs, 4);

  // Moving HEAD forces a rerun.
  git('commit', '-q', '--allow-empty', '-m', 'advance head');
  runCached();
  assert.equal(runs, 5, 'HEAD change must rerun');
  runCached();
  assert.equal(runs, 5);

  // Changed-only scope is part of the fingerprint.
  runCached({ changedFiles: ['tasks/TASK-B.task.md'] });
  assert.equal(runs, 6, 'changed-file scope change must rerun');

  // A failed audit result is cached and returned as-is.
  outcome = { ok: false, marker: 'fail' };
  const failed = runCached();
  assert.equal(runs, 7);
  assert.equal(failed.ok, false);
  const failedAgain = runCached();
  assert.equal(runs, 7, 'failed result must be reused when inputs are unchanged');
  assert.equal(failedAgain.ok, false);
  outcome = { ok: true, marker: 'pass' };

  // --staged never uses the cache.
  runCached({ staged: true });
  runCached({ staged: true });
  assert.equal(runs, 9, '--staged must always run the audit');
  // Staged runs never write the cache, so the earlier failed entry still matches.
  const afterStaged = runCached();
  assert.equal(runs, 9, 'non-staged run with unchanged inputs reuses the earlier cached entry');
  assert.equal(afterStaged.ok, false);

  // Unreadable fingerprint input (no git HEAD) means a full run every time.
  const outside = mkdtempSync(path.join(os.tmpdir(), 'atm-audit-fp-nogit-'));
  try {
    const before = runs;
    runTasksAuditWithFingerprintCache(outside, {}, audit);
    runTasksAuditWithFingerprintCache(outside, {}, audit);
    assert.equal(runs - before, 2, 'no fingerprint must force a full run');
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
  console.log('audit-fingerprint-cache.test.ts: all assertions passed');
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
