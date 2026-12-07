import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDeterministicTaskIntent } from '../../packages/cli/src/commands/next/route-resolution/intent.ts';
import { inspectImportedTaskQueue } from '../../packages/cli/src/commands/next/route-resolution/queue-inspection.ts';
import { listTaskCardFiles } from '../../packages/cli/src/commands/next/route-resolution/task-card-discovery.ts';

const root = mkdtempSync(path.join(tmpdir(), 'atm-next-discovery-'));

function write(relativePath: string, content: string) {
  const absolutePath = path.join(root, relativePath);
  mkdirSync(path.dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, content, 'utf8');
}

// No explicit scope, so the scope is inferred from the bare artifact file name.
function card(taskId: string) {
  return `---\ntask_id: ${taskId}\ntitle: ${taskId}\nstatus: planned\n---\n\nProduces report.json and later.json.\n`;
}

try {
  const ids = ['TASK-PERF-0001', 'TASK-PERF-0002', 'TASK-PERF-0003'];
  for (const id of ids) write(`docs/tasks/${id}.task.md`, card(id));
  write('artifacts/run/report.json', '{}\n');

  // Linked worktrees (a .git file pointing into .git/worktrees) and leftovers
  // under .claude/worktrees are duplicate checkouts.
  write('.claude/worktrees/agent-a/.git', 'gitdir: /repo/.git/worktrees/agent-a\n');
  write('.claude/worktrees/agent-a/docs/tasks/TASK-PERF-0001.task.md', card('TASK-PERF-0001'));
  write('.claude/worktrees/leftover/docs/tasks/TASK-PERF-0002.task.md', card('TASK-PERF-0002'));
  write('docs/wt/.git', 'gitdir: C:\\repo\\.git\\worktrees\\wt\n');
  write('docs/wt/tasks/TASK-PERF-0003.task.md', card('TASK-PERF-0003'));
  // A submodule and a nested clone are separate repositories and stay visible.
  write('docs/planning-submodule/.git', 'gitdir: ../../.git/modules/planning-submodule\n');
  write('docs/planning-submodule/tasks/TASK-SUB-0001.task.md', card('TASK-SUB-0001'));
  write('docs/planning-clone/.git/HEAD', 'ref: refs/heads/main\n');
  write('docs/planning-clone/tasks/TASK-CLONE-0001.task.md', card('TASK-CLONE-0001'));

  const discovered = listTaskCardFiles(root)
    .map((filePath) => path.relative(root, filePath).replace(/\\/g, '/'))
    .sort();
  assert.deepEqual(discovered, [
    'docs/planning-clone/tasks/TASK-CLONE-0001.task.md',
    'docs/planning-submodule/tasks/TASK-SUB-0001.task.md',
    ...ids.map((id) => `docs/tasks/${id}.task.md`)
  ], 'nested worktree copies are skipped; separate repositories are not');

  // A worktree passed as the scan root itself is still scanned.
  assert.equal(listTaskCardFiles(path.join(root, '.claude/worktrees/agent-a')).length, 1);

  const artifactsRoot = path.join(root, 'artifacts');
  const originalReaddirSync = fs.readdirSync;
  let artifactWalks = 0;
  fs.readdirSync = ((target: fs.PathLike, ...rest: unknown[]) => {
    if (path.resolve(String(target)) === artifactsRoot) artifactWalks += 1;
    return (originalReaddirSync as (...args: unknown[]) => unknown)(target, ...rest);
  }) as typeof fs.readdirSync;
  syncBuiltinESMExports();

  try {
    const intent = createDeterministicTaskIntent('implement task card TASK-PERF-0001 TASK-PERF-0002');
    const scopeOf = (taskId: string) => inspectImportedTaskQueue(root, intent)
      .tasks.find((task) => task.workItemId === taskId)?.scopePaths;

    assert.deepEqual(scopeOf('TASK-PERF-0001'), ['artifacts/run/report.json']);
    assert.equal(artifactWalks, 1, 'the artifact index is built once per invocation, not once per card');

    write('artifacts/run/later.json', '{}\n');
    artifactWalks = 0;
    assert.deepEqual(scopeOf('TASK-PERF-0001'), ['artifacts/run/later.json', 'artifacts/run/report.json']);
    assert.equal(artifactWalks, 1, 'a later invocation rebuilds the index instead of reusing a stale one');
  } finally {
    fs.readdirSync = originalReaddirSync;
    syncBuiltinESMExports();
  }

  console.log('[next-prompt-discovery-performance] ok');
} finally {
  rmSync(root, { recursive: true, force: true });
}
