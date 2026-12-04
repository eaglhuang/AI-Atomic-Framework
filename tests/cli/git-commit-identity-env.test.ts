import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveActorGitIdentityForCommit } from '../../packages/cli/src/commands/git-governance/implementation.ts';
import { resolveGitIdentityProfile, writePreparedRuntimeIdentity } from '../../packages/cli/src/commands/git-governance/implementation/identity-check-command.ts';

const keys = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'ATM_GIT_NAME', 'ATM_GIT_EMAIL'];
const saved = new Map(keys.map((key) => [key, process.env[key]]));
const cwd = mkdtempSync(path.join(os.tmpdir(), 'atm-identity-env-'));
try {
  for (const key of keys) delete process.env[key];
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.GIT_CONFIG_SYSTEM = '/dev/null';
  const git = (...args: string[]) => execFileSync('git', args, { cwd });
  git('init', '-q');
  git('config', 'user.name', 'repo-local-other');
  git('config', 'user.email', 'other@example.invalid');

  const fallback = resolveActorGitIdentityForCommit(cwd, 'probe-agent');
  assert.equal(fallback.gitName, 'repo-local-other');
  assert.match(String((fallback as { warning?: string }).warning), /identity set --actor probe-agent/);

  process.env.GIT_AUTHOR_NAME = 'env-agent';
  process.env.GIT_AUTHOR_EMAIL = 'env-agent@example.invalid';
  assert.deepEqual(resolveActorGitIdentityForCommit(cwd, 'probe-agent'), {
    gitName: 'env-agent', gitEmail: 'env-agent@example.invalid'
  });
  // Config verification (git check / git prepare) keeps comparing against git config.
  assert.equal(resolveGitIdentityProfile(cwd, 'probe-agent', null).gitName, 'repo-local-other');

  writePreparedRuntimeIdentity(cwd, 'probe-agent', 'saved-agent', 'saved-agent@example.invalid', null);
  assert.equal(resolveActorGitIdentityForCommit(cwd, 'probe-agent').gitName, 'saved-agent');
  console.log('ok git commit identity env');
} finally {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(cwd, { recursive: true, force: true });
}
