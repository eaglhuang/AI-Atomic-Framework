import { execFileSync } from 'node:child_process';
import { createSanitizedGitEnv } from './git-process-port.ts';

/** Local Git configuration port; identity policy stays in the caller. */
export function readGitConfig(cwd: string, key: string): string | null {
  try {
    const value = execFileSync('git', ['config', '--local', '--get', key], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: createSanitizedGitEnv(),
    }).trim();
    return value || null;
  } catch {
    return null;
  }
}

export function writeGitConfig(cwd: string, key: string, value: string): void {
  execFileSync('git', ['config', '--local', key, value], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: createSanitizedGitEnv(),
  });
}

/** Effective value (local, then global/system), so a newcomer's existing git identity is reused. */
export function readEffectiveGitConfig(cwd: string, key: string): string | null {
  try {
    const value = execFileSync('git', ['config', '--get', key], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: createSanitizedGitEnv(),
    }).trim();
    return value || null;
  } catch {
    return null;
  }
}

/**
 * Identity used when no ATM actor identity exists. Commit paths follow Git's own
 * precedence (GIT_AUTHOR_* before git config) so a caller's explicit author is not
 * overwritten, and they report when config attributes the actor to another name.
 */
export function resolveFallbackGitIdentity(cwd: string, actorId: string, honorGitAuthorEnv: boolean): {
  gitName: string | null; gitEmail: string | null; warning?: string;
} {
  const envName = honorGitAuthorEnv ? process.env.GIT_AUTHOR_NAME?.trim() || null : null;
  const envEmail = honorGitAuthorEnv ? process.env.GIT_AUTHOR_EMAIL?.trim() || null : null;
  const gitName = envName ?? readEffectiveGitConfig(cwd, 'user.name');
  const gitEmail = envEmail ?? readEffectiveGitConfig(cwd, 'user.email');
  if (!honorGitAuthorEnv || envName || !gitName || gitName === actorId) return { gitName, gitEmail };
  return {
    gitName,
    gitEmail,
    warning: `Git author "${gitName}" comes from git config, not from actor "${actorId}". To attribute commits to this actor, run: node atm.mjs identity set --actor ${actorId} --git-name "<name>" --git-email "<email>" --json`,
  };
}
