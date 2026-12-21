import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SMALL_CHANGE_LOG_RELATIVE_PATH,
  SMALL_CHANGE_POLICY_RELATIVE_PATH,
  SMALL_CHANGE_POLICY_SCHEMA_ID,
  evaluateSmallChangeEligibility,
  readSmallChangePolicy,
  runSmallChangeCommit,
  smallChangePathMatches,
  type SmallChangePolicy,
} from './small-change-commit.ts';

const policy: SmallChangePolicy = {
  schemaId: SMALL_CHANGE_POLICY_SCHEMA_ID,
  allow: ['docs/**/*.md', 'artwork/**/*.png'],
  deny: ['docs/governance/**', 'packages/**', '**/*.json', '.atm/**'],
};

// Glob semantics: '**/' is an optional prefix, '**' spans directories, '*' stays within one segment.
assert.equal(smallChangePathMatches('docs/a.md', 'docs/**/*.md'), true);
assert.equal(smallChangePathMatches('docs/x/y/a.md', 'docs/**/*.md'), true);
assert.equal(smallChangePathMatches('docs/a.txt', 'docs/**/*.md'), false);
assert.equal(smallChangePathMatches('artwork/icons/a.png', 'artwork/**/*.png'), true);
assert.equal(smallChangePathMatches('docs\\x\\a.md', 'docs/**/*.md'), true, 'backslash paths normalize');
assert.equal(smallChangePathMatches('docs/a/b.md', 'docs/*.md'), false, 'single star does not cross directories');

// Allow-only paths are eligible; deny wins over allow; non-whitelisted paths are refused.
const allowed = evaluateSmallChangeEligibility({ policy, files: ['docs/a.md', 'artwork/x.png'], stagedFiles: [] });
assert.equal(allowed.eligible, true, JSON.stringify(allowed.reasons));
const denied = evaluateSmallChangeEligibility({ policy, files: ['docs/governance/g.md'], stagedFiles: [] });
assert.equal(denied.eligible, false);
assert.ok(denied.reasons.some((reason) => reason.startsWith('denied:docs/governance/g.md')));
const notWhitelisted = evaluateSmallChangeEligibility({ policy, files: ['packages/cli/a.ts'], stagedFiles: [] });
assert.ok(notWhitelisted.reasons.some((reason) => reason.startsWith('denied:packages/cli/a.ts') || reason.startsWith('not-whitelisted:')));
const jsonFile = evaluateSmallChangeEligibility({ policy, files: ['docs/data.json'], stagedFiles: [] });
assert.equal(jsonFile.eligible, false, 'JSON is never eligible under a deny-all-json policy');
const traversal = evaluateSmallChangeEligibility({ policy, files: ['../escape.md'], stagedFiles: [] });
assert.ok(traversal.reasons.some((reason) => reason.startsWith('unsafe-path:')));
const emptyRequest = evaluateSmallChangeEligibility({ policy, files: [], stagedFiles: [] });
assert.deepEqual(emptyRequest.reasons, ['no-files-requested']);

// Foreign staged residue blocks the flow: the shared index must contain only the requested files.
const foreign = evaluateSmallChangeEligibility({ policy, files: ['docs/a.md'], stagedFiles: ['docs/other.md'] });
assert.equal(foreign.eligible, false);
assert.ok(foreign.reasons.includes('foreign-staged:docs/other.md'));

// Fail-closed policy loading.
const workspace = mkdtempSync(path.join(os.tmpdir(), 'atm-small-change-'));
try {
  assert.equal(readSmallChangePolicy(workspace).ok, false, 'absent policy disables the flow');
  mkdirSync(path.join(workspace, 'config'), { recursive: true });
  writeFileSync(path.join(workspace, SMALL_CHANGE_POLICY_RELATIVE_PATH), '{"schemaId":"wrong","allow":["docs/**/*.md"],"deny":[]}', 'utf8');
  assert.equal(readSmallChangePolicy(workspace).ok, false, 'wrong schemaId disables the flow');
  writeFileSync(path.join(workspace, SMALL_CHANGE_POLICY_RELATIVE_PATH), `{"schemaId":"${SMALL_CHANGE_POLICY_SCHEMA_ID}","allow":[],"deny":[]}`, 'utf8');
  assert.equal(readSmallChangePolicy(workspace).ok, false, 'empty allow disables the flow');
  writeFileSync(path.join(workspace, SMALL_CHANGE_POLICY_RELATIVE_PATH), '{not json', 'utf8');
  assert.equal(readSmallChangePolicy(workspace).ok, false, 'invalid JSON disables the flow');
} finally {
  rmSync(workspace, { recursive: true, force: true });
}

// The shipped ATM policy must never whitelist governance, runtime, or code paths (proposal section 2).
const shippedPolicy = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../../config/small-change-policy.json', import.meta.url)), 'utf8')) as SmallChangePolicy;
const forbiddenSamples = [
  '.atm/history/tasks/X.json', 'docs/governance/x.md', 'docs/reports/r.md', 'docs/ai_atomic_framework/p.md',
  'AGENTS.md', 'CLAUDE.md', '.claude/settings.json', 'packages/cli/src/a.ts', 'tests/cli/a.test.ts',
  'scripts/a.ts', 'release/atm-root-drop/a.js', 'package.json', 'compatibility-matrix.json',
  'known-bad-versions.json', 'config/small-change-policy.json', 'docs/some-registry.json',
];
for (const sample of forbiddenSamples) {
  const verdict = evaluateSmallChangeEligibility({ policy: shippedPolicy, files: [sample], stagedFiles: [] });
  assert.equal(verdict.eligible, false, `shipped policy must not whitelist ${sample}`);
}
assert.equal(evaluateSmallChangeEligibility({ policy: shippedPolicy, files: ['docs/notes/a.md'], stagedFiles: [] }).eligible, true);

// Integration: a real temporary repository exercises dry-run, commit, append-only log and rollback.
const repo = mkdtempSync(path.join(os.tmpdir(), 'atm-small-change-repo-'));
const identity = { gitName: 'Small Change Tester', gitEmail: 'tester@example.invalid' };
const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: identity.gitName,
  GIT_AUTHOR_EMAIL: identity.gitEmail,
  GIT_COMMITTER_NAME: identity.gitName,
  GIT_COMMITTER_EMAIL: identity.gitEmail,
};
const git = (args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
try {
  git(['init', '-q']);
  mkdirSync(path.join(repo, 'config'), { recursive: true });
  mkdirSync(path.join(repo, 'docs', 'governance'), { recursive: true });
  mkdirSync(path.join(repo, 'packages'), { recursive: true });
  writeFileSync(path.join(repo, SMALL_CHANGE_POLICY_RELATIVE_PATH), JSON.stringify(policy, null, 2), 'utf8');
  writeFileSync(path.join(repo, 'docs', 'a.md'), '# A\n', 'utf8');
  writeFileSync(path.join(repo, 'docs', 'governance', 'g.md'), '# G\n', 'utf8');
  writeFileSync(path.join(repo, 'packages', 'x.ts'), 'export {};\n', 'utf8');
  git(['add', '--', SMALL_CHANGE_POLICY_RELATIVE_PATH, 'docs/a.md', 'docs/governance/g.md', 'packages/x.ts']);
  git(['commit', '-q', '--message', 'init']);
  const headBefore = git(['rev-parse', 'HEAD']);

  writeFileSync(path.join(repo, 'docs', 'a.md'), '# A updated\n', 'utf8');

  // Ineligible requests write nothing and report reasons.
  const ineligible = runSmallChangeCommit({ cwd: repo, actorId: 'tester', ...identity, message: 'docs: x', files: ['packages/x.ts'], dryRun: false });
  assert.equal(ineligible.kind, 'ineligible');
  assert.equal(git(['rev-parse', 'HEAD']), headBefore);
  assert.equal(existsSync(path.join(repo, SMALL_CHANGE_LOG_RELATIVE_PATH)), false);

  // Dry-run previews without writes.
  const preview = runSmallChangeCommit({ cwd: repo, actorId: 'tester', ...identity, message: 'docs: update a', files: ['docs/a.md'], dryRun: true });
  assert.equal(preview.kind, 'preview');
  assert.equal(git(['rev-parse', 'HEAD']), headBefore);
  assert.equal(existsSync(path.join(repo, SMALL_CHANGE_LOG_RELATIVE_PATH)), false);

  // Eligible commit: trailer, log line and clean index.
  const committed = runSmallChangeCommit({ cwd: repo, actorId: 'tester', ...identity, message: 'docs: update a', files: ['docs/a.md'], dryRun: false });
  assert.equal(committed.kind, 'committed');
  const commitMessage = git(['log', '-1', '--format=%B']);
  assert.match(commitMessage, /^ATM-Trace: small-change$/m);
  assert.match(commitMessage, /^ATM-Actor: tester$/m);
  assert.equal(git(['rev-parse', 'HEAD']) !== headBefore, true);
  const logAfterFirst = readFileSync(path.join(repo, SMALL_CHANGE_LOG_RELATIVE_PATH), 'utf8').trim().split('\n');
  assert.equal(logAfterFirst.length, 1);
  assert.equal(JSON.parse(logAfterFirst[0]).trailer, 'ATM-Trace: small-change');
  assert.equal(git(['diff', '--cached', '--name-only']), '');

  // Append-only: a second eligible commit extends the log, never rewrites it.
  writeFileSync(path.join(repo, 'docs', 'a.md'), '# A again\n', 'utf8');
  const second = runSmallChangeCommit({ cwd: repo, actorId: 'tester', ...identity, message: 'docs: again', files: ['docs/a.md'], dryRun: false });
  assert.equal(second.kind, 'committed');
  const logAfterSecond = readFileSync(path.join(repo, SMALL_CHANGE_LOG_RELATIVE_PATH), 'utf8').trim().split('\n');
  assert.equal(logAfterSecond.length, 2);
  assert.equal(logAfterSecond[0], logAfterFirst[0], 'earlier log line is untouched');

  // Rollback: a rejecting pre-commit hook must leave no log line and no staged residue.
  const hookDir = path.join(repo, '.git', 'hooks');
  mkdirSync(hookDir, { recursive: true });
  const hookPath = path.join(hookDir, 'pre-commit');
  writeFileSync(hookPath, '#!/bin/sh\nexit 1\n', 'utf8');
  chmodSync(hookPath, 0o755);
  writeFileSync(path.join(repo, 'docs', 'a.md'), '# A third\n', 'utf8');
  const logBeforeRollback = readFileSync(path.join(repo, SMALL_CHANGE_LOG_RELATIVE_PATH), 'utf8');
  const headBeforeRollback = git(['rev-parse', 'HEAD']);
  assert.throws(() => runSmallChangeCommit({ cwd: repo, actorId: 'tester', ...identity, message: 'docs: third', files: ['docs/a.md'], dryRun: false }));
  assert.equal(readFileSync(path.join(repo, SMALL_CHANGE_LOG_RELATIVE_PATH), 'utf8'), logBeforeRollback, 'rejected commit leaves the log unchanged');
  assert.equal(git(['rev-parse', 'HEAD']), headBeforeRollback);
  assert.equal(git(['diff', '--cached', '--name-only']), '', 'rejected commit leaves no staged residue');
} finally {
  rmSync(repo, { recursive: true, force: true });
}

console.log('small-change-commit tests passed');
