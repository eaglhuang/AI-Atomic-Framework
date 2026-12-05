import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { resolveExpectedGitIdentityForActor } from '../../packages/cli/src/commands/hook/pre-commit/support.ts';

const actor = 'unprofiled-actor';
const keys = ['GIT_CONFIG_NOSYSTEM', 'GIT_CONFIG_GLOBAL', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_DIR', 'GIT_WORK_TREE'];

function withRepository(run: (root: string) => void) {
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  process.env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : os.devNull;
  const root = mkdtempSync(path.join(os.tmpdir(), 'atm-fallback-identity-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: root });
    run(root);
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  }
}

test('pre-commit accepts the git identity the governed commit wrapper falls back to', () => withRepository((root) => {
  execFileSync('git', ['config', 'user.name', 'Config Author'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 'config@example.invalid'], { cwd: root });
  const fromConfig = resolveExpectedGitIdentityForActor(root, actor);
  assert.deepEqual([fromConfig.source, fromConfig.gitName, fromConfig.gitEmail], ['git-fallback', 'Config Author', 'config@example.invalid']);
  process.env.GIT_AUTHOR_NAME = 'Env Author';
  process.env.GIT_AUTHOR_EMAIL = 'env@example.invalid';
  const fromEnv = resolveExpectedGitIdentityForActor(root, actor);
  assert.deepEqual([fromEnv.gitName, fromEnv.gitEmail], ['Env Author', 'env@example.invalid']);
}));

test('an actor without any git identity still has a missing profile', () => withRepository((root) => {
  assert.equal(resolveExpectedGitIdentityForActor(root, actor).source, 'missing');
}));
