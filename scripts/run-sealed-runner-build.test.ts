import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addSparseSealedWorktree, cleanupStaleSealedBuildWorktrees, removeTreeWithoutFollowingLinks, sealedBuildDiskShortfall, SEALED_BUILD_MIN_FREE_BYTES, syncGeneratedArtifacts } from './run-sealed-runner-build.ts';
import { existsSync, lstatSync, symlinkSync } from 'node:fs';
import { captureSealedRunnerPublicationSnapshot } from './sealed-runner-publication.ts';

const root = mkdtempSync(path.join(os.tmpdir(), 'atm-sealed-sync-'));
const source = path.join(root, 'source');
const target = path.join(root, 'target');
const artifact = 'release/atm-onefile/atm.mjs';

try {
  mkdirSync(path.dirname(path.join(source, artifact)), { recursive: true });
  mkdirSync(path.dirname(path.join(target, artifact)), { recursive: true });
  writeFileSync(path.join(source, artifact), 'sealed build bytes\n');
  writeFileSync(path.join(target, artifact), 'foreign dirty bytes\n');

  const result = syncGeneratedArtifacts(source, target, 'onefile', [artifact]);
  assert.deepEqual(result.preservedPaths, [artifact]);
  assert.equal(readFileSync(path.join(target, artifact), 'utf8'), 'foreign dirty bytes\n');
  console.log('[sealed-runner-build] preserves pre-existing generated WIP');
} finally {
  rmSync(root, { recursive: true, force: true });
}

const publicationRoot = mkdtempSync(path.join(os.tmpdir(), 'atm-publication-snapshot-'));
try {
  execFileSync('git', ['init'], { cwd: publicationRoot, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'test'], { cwd: publicationRoot, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: publicationRoot, stdio: 'ignore' });
  const taskId = 'TASK-PUBLICATION-0001';
  mkdirSync(path.join(publicationRoot, 'release/atm-onefile'), { recursive: true });
  mkdirSync(path.join(publicationRoot, 'packages/cli/dist'), { recursive: true });
  writeFileSync(path.join(publicationRoot, 'package.json'), '{}\n');
  writeFileSync(path.join(publicationRoot, 'release/atm-onefile/atm.mjs'), 'baseline runner\n', { encoding: 'utf8', flag: 'w' });
  writeFileSync(path.join(publicationRoot, 'packages/cli/dist/foreign.js'), 'baseline foreign\n', { encoding: 'utf8', flag: 'w' });
  mkdirSync(path.join(publicationRoot, '.atm/history/tasks'), { recursive: true });
  mkdirSync(path.join(publicationRoot, '.atm/runtime/locks'), { recursive: true });
  writeFileSync(path.join(publicationRoot, `.atm/history/tasks/${taskId}.json`), JSON.stringify({
    workItemId: taskId,
    status: 'running',
    claim: { actorId: 'steward', state: 'active', heartbeatAt: new Date().toISOString(), ttlSeconds: 600, files: ['release/atm-onefile/atm.mjs'] }
  }));
  writeFileSync(path.join(publicationRoot, `.atm/runtime/locks/${taskId}.lock.json`), JSON.stringify({
    workItemId: taskId,
    actorId: 'steward', lockedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString(), ttlSeconds: 600, files: ['release/atm-onefile/atm.mjs', 'packages/cli/dist/foreign.js']
  }));
  writeFileSync(path.join(publicationRoot, '.atm/runtime/locks/ATM-FRAMEWORK-TEMP-steward.lock.json'), JSON.stringify({
    workItemId: 'ATM-FRAMEWORK-TEMP-steward', linkedTaskId: taskId,
    actorId: 'steward', lockedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString(), ttlSeconds: 600, files: ['packages/cli/dist/foreign.js']
  }));
  execFileSync('git', ['add', '.'], { cwd: publicationRoot, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'fixture'], { cwd: publicationRoot, stdio: 'ignore' });
  writeFileSync(path.join(publicationRoot, 'release/atm-onefile/atm.mjs'), 'task candidate\n');
  writeFileSync(path.join(publicationRoot, 'packages/cli/dist/foreign.js'), 'foreign candidate\n');
  const snapshots = captureSealedRunnerPublicationSnapshot({ cwd: publicationRoot, stewardActorId: 'steward', buildTarget: 'full', publicationTaskId: taskId });
  assert.ok(!snapshots.scopedSnapshot.preexistingDirtyPaths.includes('release/atm-onefile/atm.mjs'), 'own publication surface must be excluded from scoped preservation');
  assert.ok(!snapshots.scopedSnapshot.preexistingDirtyPaths.includes('packages/cli/dist/foreign.js'), 'current producer publication-lock scope supplements task scope for generated outputs');
  assert.ok(snapshots.takeoverSnapshot.preexistingDirtyPaths.includes('release/atm-onefile/atm.mjs'), 'physical takeover snapshot must include current-task generated output');
  assert.ok(snapshots.takeoverSnapshot.preexistingDirtyPaths.includes('packages/cli/dist/foreign.js'), 'physical takeover snapshot must include foreign generated output');
  console.log('[sealed-runner-build] separates scoped preservation from physical takeover snapshots');
} finally {
  rmSync(publicationRoot, { recursive: true, force: true });
}

const diskRoot = mkdtempSync(path.join(os.tmpdir(), 'atm-sealed-disk-'));
try {
  assert.equal(sealedBuildDiskShortfall(diskRoot, 1), null, 'enough free space must pass');
  const shortfall = sealedBuildDiskShortfall(diskRoot, Number.MAX_SAFE_INTEGER);
  assert.ok(shortfall?.startsWith('Insufficient free disk for sealed runner build'), 'shortfall must be rejected with a message');
  assert.equal(SEALED_BUILD_MIN_FREE_BYTES, 15 * 1024 ** 3, 'default threshold is 15 GiB');
  console.log('[sealed-runner-build] rejects builds below the free-disk threshold');
} finally {
  rmSync(diskRoot, { recursive: true, force: true });
}

const staleRoot = mkdtempSync(path.join(os.tmpdir(), 'atm-sealed-stale-'));
try {
  const deadPid = 999999;
  const livePid = process.pid;
  const base = path.join(staleRoot, '.atm-temp', 'sealed-runner-build');
  const stale = path.join(base, `${deadPid}-abcdef123456`);
  const live = path.join(base, `${livePid}-abcdef123456`);
  const foreign = path.join(base, 'not-a-build');
  const outside = path.join(staleRoot, 'outside-host-modules');
  mkdirSync(path.join(stale, 'src'), { recursive: true });
  mkdirSync(path.join(live, 'src'), { recursive: true });
  mkdirSync(foreign, { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(path.join(outside, 'host.txt'), 'host node_modules must survive\n');
  writeFileSync(path.join(stale, 'src', 'a.txt'), 'stale\n');
  writeFileSync(path.join(live, 'src', 'a.txt'), 'live\n');
  symlinkSync(outside, path.join(stale, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  symlinkSync(outside, path.join(live, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');

  const removed = cleanupStaleSealedBuildWorktrees({ repoRoot: staleRoot, isProcessAlive: (pid) => pid === livePid });
  assert.deepEqual(removed, [`${deadPid}-abcdef123456`], 'only the dead-PID entry may be removed');
  assert.equal(existsSync(stale), false, 'dead-PID residue must be removed');
  assert.equal(existsSync(live), true, 'live-PID build must be kept');
  assert.equal(existsSync(foreign), true, 'non-build names must be kept');
  assert.equal(readFileSync(path.join(live, 'src', 'a.txt'), 'utf8'), 'live\n');
  assert.equal(readFileSync(path.join(outside, 'host.txt'), 'utf8'), 'host node_modules must survive\n', 'junction target must not be traversed');

  const linkTarget = path.join(staleRoot, 'linked-target');
  mkdirSync(linkTarget, { recursive: true });
  writeFileSync(path.join(linkTarget, 'keep.txt'), 'keep\n');
  const junctionDir = path.join(staleRoot, 'junction-root');
  symlinkSync(linkTarget, junctionDir, process.platform === 'win32' ? 'junction' : 'dir');
  removeTreeWithoutFollowingLinks(junctionDir);
  assert.equal(lstatSync(junctionDir, { throwIfNoEntry: false }), undefined, 'junction itself is removed');
  assert.equal(readFileSync(path.join(linkTarget, 'keep.txt'), 'utf8'), 'keep\n', 'removal must not follow junctions');
  console.log('[sealed-runner-build] cleans only dead-PID residue and never follows junctions');
} finally {
  rmSync(staleRoot, { recursive: true, force: true });
}

const sparseRoot = mkdtempSync(path.join(os.tmpdir(), 'atm-sealed-sparse-'));
try {
  const repo = path.join(sparseRoot, 'repo');
  const worktree = path.join(sparseRoot, 'wt');
  mkdirSync(path.join(repo, 'research', 'paper-v2'), { recursive: true });
  mkdirSync(path.join(repo, 'packages'), { recursive: true });
  writeFileSync(path.join(repo, 'research', 'paper-v2', 'big.txt'), 'large\n');
  writeFileSync(path.join(repo, 'packages', 'keep.txt'), 'keep\n');
  const git = (args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
  git(['add', '-A']);
  git(['commit', '-m', 'init']);
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  addSparseSealedWorktree(repo, worktree, sha);
  assert.equal(existsSync(path.join(worktree, 'research', 'paper-v2')), false, 'research/paper-v2 must not be checked out');
  assert.equal(readFileSync(path.join(worktree, 'packages', 'keep.txt'), 'utf8').trim(), 'keep', 'other paths must be checked out');
  console.log('[sealed-runner-build] packaging worktree excludes research/paper-v2');
} finally {
  rmSync(sparseRoot, { recursive: true, force: true });
}
