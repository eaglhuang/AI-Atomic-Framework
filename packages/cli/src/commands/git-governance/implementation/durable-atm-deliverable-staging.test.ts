import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { issueWorkAdmissionTicket } from '../../../../../core/src/broker/work-admission-ticket.ts';
import { resolveTaskScopedCommitBundle } from './commit-bundle-resolution.ts';

// INV-ATM-009: `--auto-stage` must deliver a task-declared durable `.atm/`
// artifact (classified by atm-deliverable-paths) and must keep declared
// runtime control state, and undeclared durable files, out of the bundle.
const root = mkdtempSync(path.join(os.tmpdir(), 'atm-durable-autostage-'));
const taskId = 'TASK-DURABLE-STAGE';
const actorId = 'actor-a';
const durable = '.atm/runtime/pinned-runner.json';
const controlState = '.atm/runtime/locks/TASK-DURABLE-STAGE.lock.json';
const undeclared = '.atm/runtime/other-durable.json';
const now = new Date().toISOString();
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file: string, value: unknown) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
};
try {
  git('init', '-q');
  git('config', 'user.name', 'Actor A');
  git('config', 'user.email', 'a@example.invalid');
  put('.gitignore', '.atm/runtime/locks/\n.atm/runtime/pinned-runner.json\n');
  put('src/owned.ts', 'export const value = 1;\n');
  git('add', '.');
  git('commit', '-qm', 'fixture');
  const files = ['src/owned.ts', durable, controlState];
  const task = {
    workItemId: taskId, status: 'running', scopePaths: files, deliverables: files, taskDirectionLock: { allowedFiles: files },
    claim: { actorId, leaseId: 'lease-a', claimedAt: now, heartbeatAt: now, ttlSeconds: 3600, files, state: 'active' },
    workAdmissionTicket: issueWorkAdmissionTicket({ taskId, actorId, laneSessionId: null, claimGeneration: 'lease-a', allowedFiles: files, runnerSelection: { runnerKind: 'frozen', runnerRef: 'fixture', selectedAt: now } }),
  };
  put(`.atm/history/tasks/${taskId}.json`, task);
  put('src/owned.ts', 'export const value = 2;\n');
  put(durable, { pinned: true });
  put(controlState, { lock: true });
  put(undeclared, { other: true });
  const bundle = resolveTaskScopedCommitBundle({ cwd: root, taskId, actorId, taskDocument: task, autoStage: true, apply: false, message: 'fixture', trailers: [] });
  assert.ok(bundle.commitFiles.includes('src/owned.ts'), 'ordinary declared deliverable is staged');
  assert.ok(bundle.commitFiles.includes(durable), `declared durable .atm deliverable must be auto-staged: ${JSON.stringify(bundle.commitFiles)}`);
  assert.ok(!bundle.commitFiles.includes(controlState), 'declared runtime control state is never a deliverable');
  assert.ok(!bundle.commitFiles.includes(undeclared), 'undeclared durable .atm file is not absorbed');
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log('[durable-atm-deliverable-staging] ok');
