import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

import { runTasksAuditWithFingerprintCache } from '../../packages/cli/src/commands/tasks/audit-fingerprint-cache.ts';

// Invalidation cases for the tasks audit cache. Every case uses temp dirs and fake data.
// The real audit is replaced by a counting stub, so only the cache decision is tested.
const CACHE_RELATIVE_PATH = '.atm/runtime/audit-cache/tasks-audit.json';
const SOURCE_MODULE = path.resolve('packages/cli/src/commands/tasks/audit-fingerprint-cache.ts');
const SOURCE_DIR = path.dirname(SOURCE_MODULE);

const makeRepo = () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'atm-audit-inval-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const write = (relativePath: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
    writeFileSync(path.join(root, relativePath), text, 'utf8');
  };
  git('init', '-q');
  write('.atm/history/tasks/TASK-A.json', '{"workItemId":"TASK-A","status":"open"}\n');
  write('tasks/TASK-B.task.md', '# TASK-B\nstatus: open\n');
  write('.atm/history/evidence/TASK-A.json', '{"evidence":"v1"}\n');
  write('.atm/config.json', '{"taskLedger":{"enabled":true,"mode":"local"}}\n');
  write('docs/governance/tasks-audit-warning-baseline.json', '{"acknowledgedFindings":[]}\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'fixture');
  return { root, write, git };
};

const counter = () => {
  const state = { runs: 0, ok: true };
  const audit = () => {
    state.runs += 1;
    return { ok: state.ok, runs: state.runs };
  };
  return { state, audit };
};

const cleanup: string[] = [];
const track = (dir: string) => {
  cleanup.push(dir);
  return dir;
};

try {
  // Baseline: a warm cache hit, so the counter is trustworthy for every case below.
  {
    const { root } = makeRepo();
    track(root);
    const { state, audit } = counter();
    runTasksAuditWithFingerprintCache(root, {}, audit);
    runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 1, 'baseline: unchanged inputs must hit the cache');
  }

  // (a) changing one task card forces a rerun.
  {
    const { root, write } = makeRepo();
    track(root);
    const { state, audit } = counter();
    runTasksAuditWithFingerprintCache(root, {}, audit);
    write('tasks/TASK-B.task.md', '# TASK-B\nstatus: closed\n');
    runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 2, '(a) task card change must rerun');
    write('.atm/history/tasks/TASK-A.json', '{"workItemId":"TASK-A","status":"closed"}\n');
    runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 3, '(a) ledger-root task JSON change must rerun');
    console.log('(a) pass');
  }

  // (b) changing a ledger file forces a rerun.
  {
    const { root, write } = makeRepo();
    track(root);
    const { state, audit } = counter();
    runTasksAuditWithFingerprintCache(root, {}, audit);
    write('.atm/history/tasks/TASK-A.json', '{"workItemId":"TASK-A","status":"open","note":"edited"}\n');
    runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 2, '(b) ledger file change must rerun');
    console.log('(b) pass');
  }

  // (c) changing config (ledger policy in .atm/config.json) forces a rerun.
  {
    const { root, write } = makeRepo();
    track(root);
    const { state, audit } = counter();
    runTasksAuditWithFingerprintCache(root, {}, audit);
    write('.atm/config.json', '{"taskLedger":{"enabled":true,"mode":"external"}}\n');
    runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 2, '(c) ledger policy config change must rerun');
    write('.atm/config.json', '{"paths":{"tasks":"tasks"}}\n');
    runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 3, '(c) paths.tasks config change must rerun');
    console.log('(c) pass');
  }

  // (d) an ATM version change (audit program source hash) forces a rerun.
  // The module is copied into a temp dir with stub sources, so no real source file is touched.
  {
    const { root } = makeRepo();
    track(root);
    const copyRoot = track(mkdtempSync(path.join(os.tmpdir(), 'atm-audit-version-')));
    const copyDir = path.join(copyRoot, 'packages/cli/src/commands/tasks');
    mkdirSync(path.join(copyDir, 'legacy'), { recursive: true });
    mkdirSync(path.join(copyRoot, 'packages/cli/src/commands/framework-development/closure-packet-schema'), { recursive: true });
    writeFileSync(path.join(copyRoot, 'package.json'), '{"type":"module"}\n');
    copyFileSync(SOURCE_MODULE, path.join(copyDir, 'audit-fingerprint-cache.ts'));
    for (const stub of ['legacy/implementation.ts', 'audit-summary.ts', 'audit-changed-scope.ts', '../framework-development/closure-packet-schema/implementation.ts']) {
      writeFileSync(path.resolve(copyDir, stub), 'export const stub = 1;\n', 'utf8');
    }
    const copyModule = (await import(pathToFileURL(path.join(copyDir, 'audit-fingerprint-cache.ts')).href)) as typeof import('../../packages/cli/src/commands/tasks/audit-fingerprint-cache.ts');
    const { state, audit } = counter();
    copyModule.runTasksAuditWithFingerprintCache(root, {}, audit);
    copyModule.runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 1, '(d) setup: same audit version must hit the cache');
    writeFileSync(path.join(copyDir, 'audit-summary.ts'), 'export const stub = 2; // new ATM version\n', 'utf8');
    const reloaded = (await import(`${pathToFileURL(path.join(copyDir, 'audit-fingerprint-cache.ts')).href}?v=2`)) as typeof import('../../packages/cli/src/commands/tasks/audit-fingerprint-cache.ts');
    reloaded.runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 2, '(d) audit program version change must rerun');
    console.log('(d) pass');
  }

  // (e) a corrupt cache file (illegal JSON, or wrong shape) forces a rerun and is never reported as a pass.
  {
    const { root } = makeRepo();
    track(root);
    const { state, audit } = counter();
    runTasksAuditWithFingerprintCache(root, {}, audit);
    const cachePath = path.join(root, CACHE_RELATIVE_PATH);
    writeFileSync(cachePath, '{"fingerprint": "abc", "result": ', 'utf8');
    const afterCorrupt = runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 2, '(e) illegal JSON cache must rerun');
    assert.equal(afterCorrupt.ok, true);
    writeFileSync(cachePath, '["not","a","cache","entry"]\n', 'utf8');
    runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 3, '(e) wrong-shape cache must rerun');
    const repaired = JSON.parse(readFileSync(cachePath, 'utf8')) as { fingerprint: string };
    assert.equal(typeof repaired.fingerprint, 'string', '(e) cache is rewritten as valid JSON after rerun');
    console.log('(e) pass');
  }

  // (f) a cached failed result is reused as a failure and never turns into a pass.
  {
    const { root } = makeRepo();
    track(root);
    const { state, audit } = counter();
    state.ok = false;
    const first = runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(first.ok, false);
    assert.equal(state.runs, 1);
    state.ok = true; // a flipped audit outcome must not leak through an unchanged cache
    const reused = runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 1, '(f) unchanged inputs reuse the cached failure');
    assert.equal(reused.ok, false, '(f) cached failure must stay a failure');
    console.log('(f) pass');
  }

  console.log('audit-cache-invalidation.test.ts: all assertions passed');
} finally {
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true });
}
