import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildTaskflowCommitBundle } from '../commit-bundle-assembly.ts';
import { classifyAtmRepoPath } from '../atm-deliverable-paths.ts';

// ATM-BUG-2026-12-11-002: declared durable deliverables under `.atm/` (for
// example the pinned runner and a tracked task-import report) must enter the
// close bundle, while runtime control state and governance records do not.
assert.equal(classifyAtmRepoPath('src/a.ts'), 'not-atm');
assert.equal(classifyAtmRepoPath('.atm/runtime/pinned-runner.json'), 'durable-artifact');
assert.equal(classifyAtmRepoPath('.atm/history/reports/task-import/r.json'), 'durable-artifact');
assert.equal(classifyAtmRepoPath('.atm/runtime/locks/TASK-X.lock.json'), 'runtime-control-state');
assert.equal(classifyAtmRepoPath('.atm/runtime/task-direction-locks/TASK-X.json'), 'runtime-control-state');
assert.equal(classifyAtmRepoPath('.atm/history/tasks/TASK-X.json'), 'governance-record');
assert.equal(classifyAtmRepoPath('.atm/catalog/registry/actors.json'), 'governance-record');

const taskId = 'TASK-ATM-DURABLE';
const pinnedRunner = '.atm/runtime/pinned-runner.json';
const importReport = '.atm/history/reports/task-import/2026-12-09T05-05-47-699Z.json';
const runtimeLock = '.atm/runtime/locks/TASK-OTHER.lock.json';
const undeclaredAtm = '.atm/runtime/budget/default-policy.json';
const touched = [pinnedRunner, importReport, runtimeLock, undeclaredAtm, 'atm.mjs'];

function buildBundle(deliverables: string[]) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'atm-durable-deliverable-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  const write = (relativePath: string, content: string) => {
    mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
    writeFileSync(path.join(root, relativePath), content, 'utf8');
  };
  try {
    const planPath = path.join(root, `docs/tasks/${taskId}.task.md`);
    write(`docs/tasks/${taskId}.task.md`, `# ${taskId}\n`);
    write(`.atm/history/tasks/${taskId}.json`, `${JSON.stringify({
      workItemId: taskId,
      deliverables,
      scopePaths: [pinnedRunner, importReport, runtimeLock, 'atm.mjs', `.atm/history/tasks/${taskId}.json`],
      source: { planPath }
    })}\n`);
    for (const file of touched) write(file, '{"v":1}\n');
    git('init');
    git('config', 'user.email', 'validator@example.invalid');
    git('config', 'user.name', 'ATM Validator');
    git('add', '-f', '.');
    git('commit', '-m', 'bootstrap');
    for (const file of touched) write(file, '{"v":2}\n');
    return buildTaskflowCommitBundle({
      cwd: root,
      taskId,
      actorId: 'validator',
      commitMode: 'dry-run',
      planningMirrorPath: planPath,
      rosterIndexPath: null,
      planningAuthorityDeliveryOk: false
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// Declared durable deliverables below .atm/ enter the governed close bundle.
const delivered = buildBundle([pinnedRunner, importReport, 'atm.mjs']);
assert.equal(delivered.failClosed, false, `bundle must not fail closed: ${JSON.stringify(delivered.excludedReasons)}`);
for (const file of [pinnedRunner, importReport, 'atm.mjs']) {
  assert.ok(delivered.targetDeliveryFiles.includes(file), `declared durable deliverable ${file} must enter delivery files`);
  assert.ok(delivered.targetRepo.stageFiles.includes(file), `declared durable deliverable ${file} must enter the stage bundle`);
}
for (const file of [runtimeLock, undeclaredAtm]) {
  assert.ok(!delivered.targetRepo.stageFiles.includes(file), `${file} must stay out of the stage bundle`);
}

// A dirty durable .atm/ file named in scope but not declared fails closed
// with a scope amendment instead of being silently left behind.
const undeclared = buildBundle([pinnedRunner, 'atm.mjs']);
assert.equal(undeclared.failClosed, true, 'in-scope undeclared durable .atm/ file must fail closed');
assert.deepEqual(undeclared.scopeAmendment.candidateFiles, [importReport]);
assert.ok(!undeclared.targetRepo.stageFiles.includes(runtimeLock), 'runtime control state never becomes a candidate');
console.log('[atm-durable-deliverable-close-bundle] ok');
