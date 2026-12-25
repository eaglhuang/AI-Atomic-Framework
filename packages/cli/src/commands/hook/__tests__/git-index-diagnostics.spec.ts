import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  classifyGitIndexPermissionFailure,
  classifySandboxGitFailure,
  inspectGitIndexAccess,
  runGit,
  runGitLines
} from '../git-index-diagnostics.ts';

assert.equal(classifySandboxGitFailure('spawnSync git EPERM'), true);
assert.equal(classifySandboxGitFailure('permission denied on index.lock'), false);

assert.equal(classifyGitIndexPermissionFailure('unable to create .git/index.lock: permission denied'), true);
assert.equal(classifyGitIndexPermissionFailure('clean stderr'), false);

const readable = inspectGitIndexAccess(process.cwd());
assert.equal(readable.schemaId, 'atm.gitIndexDiagnostic.v1');
assert.equal(typeof readable.ok, 'boolean');

// Regression: a full-index listing above spawnSync's 1 MiB default used to fail
// with ENOBUFS and surface as ATM_GIT_INDEX_UNAVAILABLE. Output is unchanged.
const largeRoot = mkdtempSync(path.join(os.tmpdir(), 'atm-git-diag-large-'));
try {
  const git = (args: readonly string[], input?: string) => execFileSync('git', ['-C', largeRoot, ...args], { input, stdio: ['pipe', 'pipe', 'pipe'] });
  git(['init', '-q']);
  const oid = git(['hash-object', '-w', '--stdin'], 'fixture\n').toString().trim();
  const names = Array.from({ length: 30_000 }, (_, index) => `padding/${String(index).padStart(5, '0')}-${'x'.repeat(100)}.txt`);
  git(['update-index', '--index-info'], names.map((name) => `100644 ${oid}\t${name}\n`).join(''));
  // Entries are absent from the worktree and not skip-worktree: git reports each as deleted.
  const status = runGit(largeRoot, ['status', '--short']);
  assert.equal(status.exitCode, 0, status.stderr);
  assert(Buffer.byteLength(status.stdout) > 1024 * 1024, 'fixture must exceed the old 1 MiB buffer');
  assert.equal(status.stdout.split(/\r?\n/).filter(Boolean).length, names.length);
  assert.equal(runGitLines(largeRoot, ['diff', '--name-only']).length, names.length);
} finally {
  rmSync(largeRoot, { recursive: true, force: true });
}

console.log('[git-index-diagnostics.spec] ok');
