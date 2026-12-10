import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildTaskflowCommitBundle } from '../../packages/cli/src/commands/taskflow/commit-bundle-assembly.ts';
import { resolveTaskflowDeclaredFiles } from '../../packages/cli/src/commands/taskflow/task-scope.ts';

// Regression: when the planning repo and the target repo are the same and the
// task card lists its own card file as a deliverable, task-scope classifies the
// card as the planning source (stripped from the target write authority) while
// the close bundle used to re-check it as a target deliverable and fail with
// "declared deliverable ... falls outside active direction lock".

function writeJson(filePath: string, value: unknown) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function writeText(filePath: string, text: string) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, text, 'utf8');
}

function initGitRepo(repo: string) {
  mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'validator@example.invalid'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'ATM Validator'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['commit', '--allow-empty', '-m', 'bootstrap'], { cwd: repo, stdio: 'ignore' });
}

function buildFixture(name: string, options: { deliverables: string[]; allowedFiles: string[]; planningMirrorCard: string }) {
  const repo = path.join(mkdtempSync(path.join(os.tmpdir(), `atm-same-repo-card-${name}-`)), 'repo');
  initGitRepo(repo);
  const taskId = 'PROG-2-0001';
  const card = 'docs/agent-briefs/tasks/PROG/PROG-2-0001.md';
  writeText(path.join(repo, card), '# PROG-2-0001\n');
  writeText(path.join(repo, 'docs/agent-briefs/tasks/PROG/PROG-2-0002.md'), '# PROG-2-0002\n');
  // Cards are already committed planning documents; only the code deliverable is dirty.
  execFileSync('git', ['add', 'docs'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'cards'], { cwd: repo, stdio: 'ignore' });
  writeText(path.join(repo, 'src/feature.ts'), 'export const feature = true;\n');
  const taskDocument = {
    workItemId: taskId,
    deliverables: options.deliverables,
    scopePaths: options.deliverables,
    taskDirectionLock: { allowedFiles: options.allowedFiles },
    source: { planPath: card }
  };
  writeJson(path.join(repo, `.atm/history/tasks/${taskId}.json`), taskDocument);
  const bundle = buildTaskflowCommitBundle({
    cwd: repo,
    taskId,
    actorId: 'validator',
    commitMode: 'dry-run',
    planningMirrorPath: path.join(repo, options.planningMirrorCard),
    rosterIndexPath: null,
    planningAuthorityDeliveryOk: false
  });
  return { repo, taskId, card, taskDocument, bundle };
}

const card = 'docs/agent-briefs/tasks/PROG/PROG-2-0001.md';

// 1. Same-repo card deliverable: classification must agree across task-scope and the bundle.
{
  const { repo, taskId, taskDocument, bundle } = buildFixture('own-card', {
    deliverables: [card, 'src/feature.ts'],
    allowedFiles: [card, 'src/feature.ts'],
    planningMirrorCard: card
  });
  assert.ok(!resolveTaskflowDeclaredFiles(repo, taskId, taskDocument).includes(card), 'task-scope classifies the card as planning source');
  assert.equal(bundle.failClosed, false, `same-repo card deliverable must not fail closed: ${bundle.targetRepo.reason}`);
  assert.ok(bundle.targetDeliveryFiles.includes('src/feature.ts'), 'target deliverable stays in the target commit');
  assert.ok(!bundle.targetDeliveryFiles.includes(card), 'card is not a target delivery file');
  assert.ok(bundle.planningFiles.includes(card), 'card is committed by the planning closeback');
}

// 2. Fail-closed: a target deliverable outside the direction lock is still rejected.
{
  const { bundle } = buildFixture('outside-lock', {
    deliverables: [card, 'src/feature.ts', 'src/unlocked.ts'],
    allowedFiles: [card, 'src/feature.ts'],
    planningMirrorCard: card
  });
  assert.equal(bundle.failClosed, true);
  assert.match(String(bundle.targetRepo.reason), /src\/unlocked\.ts" falls outside active direction lock/);
}

// 3. Fail-closed: a card that is not the planning closeback file keeps the direction-lock check.
{
  const other = 'docs/agent-briefs/tasks/PROG/PROG-2-0002.md';
  const { bundle } = buildFixture('foreign-card', {
    deliverables: [other, 'src/feature.ts'],
    allowedFiles: ['src/feature.ts'],
    planningMirrorCard: card
  });
  assert.equal(bundle.failClosed, true);
  assert.match(String(bundle.targetRepo.reason), /PROG-2-0002\.md" falls outside active direction lock/);
}

console.log('ok: same-repo card deliverable spec passed');
