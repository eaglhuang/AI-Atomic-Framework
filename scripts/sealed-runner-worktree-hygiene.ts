import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, rmSync, rmdirSync, statfsSync, unlinkSync } from 'node:fs';
import path from 'node:path';

/**
 * Remove a path without following directory junctions/symlinks.
 * Windows sealed builds link worktree/node_modules -> host node_modules via
 * junction; recursive rmSync would traverse into the host tree and wipe it.
 */
export function removeTreeWithoutFollowingLinks(targetPath: string): void {
  let stats;
  try {
    stats = lstatSync(targetPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT') return;
    throw error;
  }

  if (stats.isSymbolicLink()) {
    unlinkSync(targetPath);
    return;
  }

  if (stats.isDirectory()) {
    for (const entry of readdirSync(targetPath)) {
      removeTreeWithoutFollowingLinks(path.join(targetPath, entry));
    }
    try {
      rmdirSync(targetPath);
    } catch {
      // Fall back for non-empty races; still never follow links.
      rmSync(targetPath, { recursive: false, force: true });
    }
    return;
  }

  unlinkSync(targetPath);
}

export function unlinkWorktreeNodeModulesLink(worktreeRoot: string): void {
  const linkedModules = path.join(worktreeRoot, 'node_modules');
  try {
    if (lstatSync(linkedModules).isSymbolicLink()) {
      unlinkSync(linkedModules);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return;
    throw error;
  }
}

export const SEALED_BUILD_MIN_FREE_BYTES = 15 * 1024 ** 3;
// Paths the packaging worktree never needs. Verified: no script under scripts/
// references research/; the onefile payload prefixes (build-onefile-release.ts)
// do not include research/.
export const SEALED_BUILD_SPARSE_EXCLUDES = ['/research/paper-v2/'] as const;
const sealedBuildWorktreeDirPattern = /^(\d+)-[0-9a-f]{12}$/;

/** Returns a rejection message when the volume holding `targetDir` has less than `minFreeBytes` available. */
export function sealedBuildDiskShortfall(targetDir: string, minFreeBytes = SEALED_BUILD_MIN_FREE_BYTES): string | null {
  const stats = statfsSync(targetDir);
  const freeBytes = Number(stats.bavail) * Number(stats.bsize);
  if (freeBytes >= minFreeBytes) return null;
  const toGiB = (bytes: number): string => (bytes / 1024 ** 3).toFixed(2);
  return `Insufficient free disk for sealed runner build: ${toGiB(freeBytes)} GiB available at ${targetDir}, `
    + `${toGiB(minFreeBytes)} GiB required. Free space or lower the threshold before retrying.`;
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException | undefined)?.code === 'EPERM';
  }
}

/**
 * Removes sealed-build worktrees left behind by dead processes. Only entries named
 * `<pid>-<sha12>` directly under this repo's `.atm-temp/sealed-runner-build` are
 * considered; live PIDs, non-directories (junctions/symlinks) and foreign names are skipped.
 * The node_modules junction is unlinked before any removal, and removal never follows links.
 */
export function cleanupStaleSealedBuildWorktrees(input: {
  readonly repoRoot: string;
  readonly isProcessAlive?: (pid: number) => boolean;
}): readonly string[] {
  const isAlive = input.isProcessAlive ?? isProcessAlive;
  const base = path.join(input.repoRoot, '.atm-temp', 'sealed-runner-build');
  if (!existsSync(base)) return [];
  const removed: string[] = [];
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    const match = sealedBuildWorktreeDirPattern.exec(entry.name);
    if (!match || !entry.isDirectory()) continue;
    if (isAlive(Number(match[1]))) continue;
    const worktreeRoot = path.join(base, entry.name);
    unlinkWorktreeNodeModulesLink(worktreeRoot);
    const remove = spawnSync('git', ['worktree', 'remove', '--force', worktreeRoot], {
      cwd: input.repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    if ((remove.status ?? 1) !== 0 || existsSync(worktreeRoot)) {
      unlinkWorktreeNodeModulesLink(worktreeRoot);
      removeTreeWithoutFollowingLinks(worktreeRoot);
    }
    removed.push(entry.name);
  }
  spawnSync('git', ['worktree', 'prune'], { cwd: input.repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return removed;
}

/**
 * Adds the packaging worktree without checking out excluded paths. Sparse rules are
 * applied before the first checkout so excluded trees are never materialized.
 */
export function addSparseSealedWorktree(gitCwd: string, worktreeRoot: string, sealedSourceSha: string): void {
  gitOrThrow(gitCwd, ['worktree', 'add', '--no-checkout', '--detach', worktreeRoot, sealedSourceSha]);
  gitOrThrow(worktreeRoot, ['sparse-checkout', 'set', '--no-cone', '/*', ...SEALED_BUILD_SPARSE_EXCLUDES.map((pattern) => `!${pattern}`)]);
  gitOrThrow(worktreeRoot, ['checkout', '--detach']);
}

function gitOrThrow(cwd: string, args: readonly string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: 'inherit' });
  if ((result.status ?? 1) !== 0 || result.error) throw new Error(`git ${args.join(' ')} failed.`);
}
