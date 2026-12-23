import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

import { auditTasks } from '../../packages/cli/src/commands/framework-development.ts';

// tasks audit walks directories with readdir withFileTypes only.
// Nested directories are walked, ignored directories are skipped, and a
// directory link (junction on Windows) is not followed, as before the change.
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'atm-tasks-audit-dirent-walk-'));
const outsideRoot = mkdtempSync(path.join(os.tmpdir(), 'atm-tasks-audit-dirent-outside-'));
const write = (base: string, relativePath: string, text: string) => {
  mkdirSync(path.dirname(path.join(base, relativePath)), { recursive: true });
  writeFileSync(path.join(base, relativePath), text, 'utf8');
};
const completed = '# Report\n\nstatus: **completed**\n';

try {
  write(tempRoot, 'package.json', '{"name":"tasks-audit-dirent-walk-fixture","type":"module"}\n');
  write(tempRoot, 'docs/a/b/c/TASK-NEST-0001-completion-report.md', completed);
  write(tempRoot, 'docs/local/TASK-IGN-0001-completion-report.md', completed);
  write(tempRoot, 'node_modules/pkg/docs/TASK-IGN-0002-completion-report.md', completed);
  write(outsideRoot, 'TASK-LNK-0001-completion-report.md', completed);
  symlinkSync(outsideRoot, path.join(tempRoot, 'docs', 'link'), 'junction');
  mkdirSync(path.join(tempRoot, 'docs', 'empty'), { recursive: true });
  write(tempRoot, 'docs/zz/TASK-LAST-0001-completion-report.md', completed);
  write(tempRoot, 'docs/aa/TASK-FIRST-0001-completion-report.md', completed);

  const report = auditTasks(tempRoot);
  const reportPaths = report.findings
    .filter((entry) => entry.code === 'ATM_TASK_AUDIT_COMPLETION_REPORT_UNVERIFIED')
    .map((entry) => path.basename(String(entry.path)))
    .sort();
  assert.deepEqual(
    reportPaths,
    ['TASK-FIRST-0001-completion-report.md', 'TASK-LAST-0001-completion-report.md', 'TASK-NEST-0001-completion-report.md'],
    'nested reports are walked; ignored dirs and the directory link are not'
  );

  const missing = auditTasks(path.join(tempRoot, 'does-not-exist'));
  assert.equal(missing.inspectedTaskCount, 0, 'a missing root yields an empty walk without throwing');

  console.log('tasks audit dirent walk: ok');
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
  rmSync(outsideRoot, { recursive: true, force: true });
}
