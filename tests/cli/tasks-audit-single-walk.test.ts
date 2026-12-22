import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

import { auditTasks } from '../../packages/cli/src/commands/framework-development.ts';

// tasks audit walks the project tree once and reuses the repo identity.
// The fixture covers JSON tasks (local and target-repo), a .task.md card,
// a completion report, and reports under ignored directories that must stay out.
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'atm-tasks-audit-single-walk-'));
const repoName = path.basename(tempRoot);
const write = (relativePath: string, text: string) => {
  mkdirSync(path.dirname(path.join(tempRoot, relativePath)), { recursive: true });
  writeFileSync(path.join(tempRoot, relativePath), text, 'utf8');
};
const writeTaskJson = (taskId: string, fields: Record<string, unknown>) =>
  write(`.atm/history/tasks/${taskId}.json`, `${JSON.stringify({ workItemId: taskId, ...fields }, null, 2)}\n`);

try {
  write('package.json', '{"name":"tasks-audit-single-walk-fixture","type":"module"}\n');
  writeTaskJson('TASK-LOC-0001', { status: 'done', target_repo: repoName, lastTransitionId: 'missing-local-transition' });
  writeTaskJson('TASK-EXT-0001', {
    status: 'done',
    target_repo: 'some-other-target-repo',
    closure_authority: 'target_repo',
    lastTransitionId: 'missing-external-transition'
  });
  write('docs/tasks/TASK-MD-0001.task.md', ['---', 'task_id: TASK-MD-0001', 'status: planned', '---', '', '# TASK-MD-0001'].join('\n'));
  write('docs/reports/TASK-LOC-0001-completion-report.md', '# Report\n\nstatus: **completed**\n');
  write('node_modules/pkg/TASK-IGN-0001-completion-report.md', '# Report\n\nstatus: **completed**\n');
  write('dist/TASK-IGN-0002-completion-report.md', '# Report\n\nstatus: **completed**\n');
  execFileSync('git', ['init', '-q'], { cwd: tempRoot, stdio: 'ignore' });

  const report = auditTasks(tempRoot);
  assert.equal(report.inspectedTaskCount, 3, 'two JSON tasks and one .task.md card must be inspected');

  const transitionMissing = report.findings
    .filter((entry) => entry.code === 'ATM_TASK_AUDIT_TRANSITION_EVENT_MISSING')
    .map((entry) => entry.taskId);
  assert.deepEqual(transitionMissing, ['TASK-LOC-0001'], 'only the local task requires a local transition event');

  const reportPaths = report.findings
    .filter((entry) => entry.code === 'ATM_TASK_AUDIT_COMPLETION_REPORT_UNVERIFIED')
    .map((entry) => entry.path);
  assert.equal(reportPaths.length, 1, 'only the completion report under docs/ is inspected');
  assert.equal(path.basename(String(reportPaths[0])), 'TASK-LOC-0001-completion-report.md');

  console.log('tasks audit single walk: ok');
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
