import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { runTaskflow } from '../../packages/cli/src/commands/taskflow.ts';
import { BUILTIN_TASKFLOW_OPENER } from '../../packages/cli/src/commands/taskflow/profile-loader.ts';

function fixture(t: TestContext, openerPath: string) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'atm-open-identity-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const profile = JSON.parse(readFileSync(new URL('../../fixtures/taskflow-profile/governed-invocable.profile.json', import.meta.url), 'utf8'));
  profile.ownerRepo = 'declared-adopter';
  profile.delegation.openerPath = openerPath;
  profile.delegation.policy.rosterSyncPolicy = 'none';
  const profilePath = path.join(cwd, 'taskflow.profile.json');
  writeFileSync(profilePath, JSON.stringify(profile));
  mkdirSync(path.join(cwd, '.atm'), { recursive: true });
  writeFileSync(path.join(cwd, '.atm/config.json'), JSON.stringify({
    schemaVersion: 'atm.config.v0.1', layoutVersion: 2,
    paths: { tasks: '.atm/history/tasks', taskEvents: '.atm/history/task-events' },
    taskLedger: { enabled: true, mode: 'auto', provider: 'atm-local', mirrorExternalTasks: true, requireCliTransitions: true }
  }));
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'base'], { cwd });
  const argv = ['open', '--cwd', cwd, '--profile', profilePath, '--task-id', 'TASK-ID-0001', '--output', 'tasks/TASK-ID-0001.task.md', '--title', 'identity'];
  return { cwd, argv };
}

for (const openerPath of [BUILTIN_TASKFLOW_OPENER, 'tools/host-opener.js']) {
  test(`adopter card takes repository identity from the profile (${openerPath})`, async (t) => {
    const { cwd, argv } = fixture(t, openerPath);
    await runTaskflow([...argv, '--write', '--actor', 'fixture-actor', '--scope-path', 'docs/a.md', '--validator', 'git diff --check']);
    const card = readFileSync(path.join(cwd, 'tasks/TASK-ID-0001.task.md'), 'utf8');
    assert.match(card, /^target_repo: declared-adopter$/m);
    assert.ok(card.includes('docs/a.md'));
    assert.match(card, /^planning_repo: declared-adopter$/m);
    assert.doesNotMatch(card, /AI-Atomic-Framework|this-repository|src\/main\.ts/);
  });
}
