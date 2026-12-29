import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  __resetMainRepoPathMemoForTests,
  resolveMainRepoPath,
} from '../../packages/cli/src/commands/framework-development/closure-packet-schema/implementation.ts';

const FAKE = { main: path.resolve('/fake/main'), one: path.resolve('/fake/one'), two: path.resolve('/fake/two'), env: path.resolve('/fake/env-dir') };

type Stub = (command: string, args: readonly string[], options: { cwd: string; encoding: 'utf8' }) => { status: number | null; stdout: string };

/** Compare paths ignoring slash style and Windows case. */
function same(actual: string | null, expected: string): void {
  const norm = (p: string) => path.resolve(p).replace(/\\/g, '/').toLowerCase();
  assert.ok(actual !== null, 'expected a path, got null');
  assert.equal(norm(actual), norm(expected));
}

function countingStub(stdoutFor: (cwd: string) => string): { calls: { count: number }; stub: Stub } {
  const calls = { count: 0 };
  const stub: Stub = (_command, _args, options) => {
    calls.count += 1;
    return { status: 0, stdout: stdoutFor(options.cwd) };
  };
  return { calls, stub };
}

test('(a) same path asked 100 times calls git once', () => {
  __resetMainRepoPathMemoForTests();
  const { calls, stub } = countingStub(() => path.join(FAKE.main, '.git'));
  const cwd = path.resolve('/fake/wt');
  let last: string | null = null;
  for (let i = 0; i < 100; i += 1) last = resolveMainRepoPath(cwd, stub);
  assert.equal(calls.count, 1);
  same(last, '/fake/main');
  __resetMainRepoPathMemoForTests();
});

test('(b) two temp repos with linked worktrees resolve to their own roots', () => {
  __resetMainRepoPathMemoForTests();
  const base = mkdtempSync(path.join(os.tmpdir(), 'resolve-memo-'));
  try {
    const git = (cwd: string, args: string[]) => {
      const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
    };
    const repoA = path.join(base, 'repo-a');
    const repoB = path.join(base, 'repo-b');
    for (const repo of [repoA, repoB]) {
      spawnSync('git', ['init', '-q', repo]);
      git(repo, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init']);
    }
    const wtA = path.join(realpathSync(base), 'wt-a');
    const wtB = path.join(realpathSync(base), 'wt-b');
    git(repoA, ['worktree', 'add', '-q', wtA]);
    git(repoB, ['worktree', 'add', '-q', wtB]);
    same(resolveMainRepoPath(wtA), repoA);
    same(resolveMainRepoPath(wtB), repoB);
    same(resolveMainRepoPath(wtA), repoA);
  } finally {
    __resetMainRepoPathMemoForTests();
    rmSync(base, { recursive: true, force: true });
  }
});

test('(c) reset clears the memo; env change without reset is keyed separately', () => {
  __resetMainRepoPathMemoForTests();
  let answer = path.join(FAKE.one, '.git');
  const calls = { count: 0 };
  const stub: Stub = () => { calls.count += 1; return { status: 0, stdout: answer }; };
  const cwd = path.resolve('/fake/wt-c');
  assert.equal(resolveMainRepoPath(cwd, stub), path.resolve('/fake/one'));
  answer = path.join(FAKE.two, '.git');
  // Same path, no reset: old value is still served from the memo.
  assert.equal(resolveMainRepoPath(cwd, stub), path.resolve('/fake/one'));
  assert.equal(calls.count, 1);
  __resetMainRepoPathMemoForTests();
  // After reset: the new value is fetched.
  assert.equal(resolveMainRepoPath(cwd, stub), path.resolve('/fake/two'));
  assert.equal(calls.count, 2);

  // Changing git-location env vars must not reuse the old answer.
  const prev = process.env.GIT_COMMON_DIR;
  try {
    process.env.GIT_COMMON_DIR = path.join(FAKE.env, '.git');
    resolveMainRepoPath(cwd, stub);
    assert.equal(calls.count, 3);
  } finally {
    if (prev === undefined) delete process.env.GIT_COMMON_DIR;
    else process.env.GIT_COMMON_DIR = prev;
    __resetMainRepoPathMemoForTests();
  }
});

test('(d) git failure is not cached; next call asks git again', () => {
  __resetMainRepoPathMemoForTests();
  const calls = { count: 0 };
  const responses: Array<{ status: number | null; stdout: string }> = [
    { status: 128, stdout: '' },
    { status: 0, stdout: path.join(FAKE.main, '.git') },
  ];
  const stub: Stub = () => { calls.count += 1; return responses.shift() ?? { status: 0, stdout: path.join(FAKE.main, '.git') }; };
  const cwd = path.resolve('/fake/wt-d');
  assert.equal(resolveMainRepoPath(cwd, stub), null);
  assert.equal(resolveMainRepoPath(cwd, stub), path.resolve('/fake/main'));
  assert.equal(calls.count, 2);
  // Success is now cached.
  assert.equal(resolveMainRepoPath(cwd, stub), path.resolve('/fake/main'));
  assert.equal(calls.count, 2);
  __resetMainRepoPathMemoForTests();
});

test('(e) same path spelled with different slashes, dot segments, and case hits one key', () => {
  __resetMainRepoPathMemoForTests();
  const { calls, stub } = countingStub(() => path.join(FAKE.main, '.git'));
  const base = path.resolve('/fake/Wt-E');
  const variants = [base, base + path.sep, path.join(base, '.'), base.replace(/\\/g, '/')];
  if (process.platform === 'win32') variants.push(base.toUpperCase(), base.toLowerCase());
  for (const v of variants) resolveMainRepoPath(v, stub);
  assert.equal(calls.count, 1);
  __resetMainRepoPathMemoForTests();
});
