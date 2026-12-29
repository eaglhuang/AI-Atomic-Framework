import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

import { runTasksAuditWithFingerprintCache } from '../../packages/cli/src/commands/tasks/audit-fingerprint-cache.ts';

// Kill switch cases: ATM_AUDIT_CACHE=0 must always run the full audit and never touch the cache file.
// Every case uses a temp dir and fake data. The real audit is replaced by a counting stub.
const CACHE_RELATIVE_PATH = '.atm/runtime/audit-cache/tasks-audit.json';

const makeRepo = () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'atm-audit-killswitch-'));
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
  write('.atm/config.json', '{"taskLedger":{"enabled":true,"mode":"local"}}\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'fixture');
  return root;
};

const counter = () => {
  const state = { runs: 0 };
  const audit = () => {
    state.runs += 1;
    return { ok: true, runs: state.runs };
  };
  return { state, audit };
};

const previous = process.env.ATM_AUDIT_CACHE;
const cleanup: string[] = [];

try {
  // (a) Switch on, cache file exists and is valid: a full rerun happens and the file is not rewritten.
  {
    delete process.env.ATM_AUDIT_CACHE;
    const root = makeRepo();
    cleanup.push(root);
    const cachePath = path.join(root, CACHE_RELATIVE_PATH);
    const { state, audit } = counter();
    runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 1, '(a) setup run populates the cache');
    assert.equal(existsSync(cachePath), true, '(a) setup run writes the cache');

    process.env.ATM_AUDIT_CACHE = '0';
    const before = readFileSync(cachePath, 'utf8');
    const beforeStat = statSync(cachePath);
    // Ensure any rewrite would be visible in mtime even on coarse filesystems.
    const past = new Date(Date.now() - 60_000);
    writeFileSync(cachePath, before, 'utf8');
    utimesSync(cachePath, past, past);
    const pastStat = statSync(cachePath);

    runTasksAuditWithFingerprintCache(root, {}, audit);
    runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 3, '(a) kill switch forces a full run on every call');
    assert.equal(readFileSync(cachePath, 'utf8'), before, '(a) cache content untouched');
    assert.equal(statSync(cachePath).mtimeMs, pastStat.mtimeMs, '(a) cache mtime untouched');
    assert.ok(beforeStat.size > 0, '(a) fixture cache was non-empty');
    console.log('(a) pass');
  }

  // (b) Switch on, no cache file: the run does not create one.
  {
    process.env.ATM_AUDIT_CACHE = '0';
    const root = makeRepo();
    cleanup.push(root);
    const cachePath = path.join(root, CACHE_RELATIVE_PATH);
    const { state, audit } = counter();
    runTasksAuditWithFingerprintCache(root, {}, audit);
    runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 2, '(b) kill switch runs the audit each time');
    assert.equal(existsSync(cachePath), false, '(b) kill switch must not create the cache file');
    console.log('(b) pass');
  }

  // (c) Switch set to a value other than 0 keeps normal caching.
  {
    process.env.ATM_AUDIT_CACHE = '1';
    const root = makeRepo();
    cleanup.push(root);
    const { state, audit } = counter();
    runTasksAuditWithFingerprintCache(root, {}, audit);
    runTasksAuditWithFingerprintCache(root, {}, audit);
    assert.equal(state.runs, 1, '(c) non-zero value keeps the cache active');
    assert.equal(existsSync(path.join(root, CACHE_RELATIVE_PATH)), true, '(c) cache written');
    console.log('(c) pass');
  }

  console.log('audit-cache-kill-switch.test.ts: all assertions passed');
} finally {
  if (previous === undefined) delete process.env.ATM_AUDIT_CACHE;
  else process.env.ATM_AUDIT_CACHE = previous;
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true });
}
