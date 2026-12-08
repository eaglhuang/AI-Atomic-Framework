import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDeterministicTaskIntent } from '../../packages/cli/src/commands/next/route-resolution/intent.ts';
import { inspectImportedTaskQueue } from '../../packages/cli/src/commands/next/route-resolution/queue-inspection.ts';
import { partitionTaskScope } from '../../packages/cli/src/commands/task-direction/scope-policy.ts';

const sandbox = mkdtempSync(path.join(tmpdir(), 'atm-next-path-memo-'));
const root = path.join(sandbox, 'repo');
const planningRoot = path.join(sandbox, 'planning');

function write(base: string, relativePath: string, content: string) {
  const absolutePath = path.join(base, relativePath);
  mkdirSync(path.dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, content, 'utf8');
}

try {
  write(root, '.atm/config.json', JSON.stringify({ taskLedger: { planningRoots: [planningRoot] } }));
  write(planningRoot, 'plans/shared.md', '# plan\n');
  const ids = ['TASK-MEMO-0001', 'TASK-MEMO-0002', 'TASK-MEMO-0003'];
  for (const id of ids) {
    write(root, `docs/tasks/${id}.task.md`,
      `---\ntask_id: ${id}\ntitle: ${id}\nstatus: planned\nscope: plans/shared.md, packages/missing.ts\n---\n`);
  }

  const probed = path.join(root, 'plans', 'shared.md');
  const originalExistsSync = fs.existsSync;
  let probes = 0;
  fs.existsSync = (target: fs.PathLike) => {
    if (path.resolve(String(target)) === probed) probes += 1;
    return originalExistsSync(target);
  };
  syncBuiltinESMExports();

  try {
    const intent = createDeterministicTaskIntent('implement task card TASK-MEMO-0001 TASK-MEMO-0002 TASK-MEMO-0003');
    const inspect = () => {
      probes = 0;
      const tasks = inspectImportedTaskQueue(root, intent).tasks.filter((task) => ids.includes(task.workItemId));
      assert.equal(tasks.length, ids.length);
      return tasks;
    };

    const external = inspect();
    assert.equal(probes, 1, 'a stored path is probed once per invocation, not once per card and use');
    for (const task of external) {
      assert.deepEqual(task.planningReadOnlyPaths, [probed.replace(path.join('repo', 'plans'), path.join('planning', 'plans')).replace(/\\/g, '/')]);
      // The shared resolver must not change what an unshared partition returns.
      const unshared = partitionTaskScope(task, { cwd: root });
      assert.deepEqual(task.planningReadOnlyPaths, unshared.planningContext.readOnlyPaths);
      assert.deepEqual(task.targetAllowedFiles, unshared.targetWork.allowedFiles);
      assert.deepEqual(task.planningMirrorPaths, unshared.targetWork.planningMirrorPaths);
    }

    write(root, 'plans/shared.md', '# local copy\n');
    const local = inspect();
    assert.equal(probes, 1);
    for (const task of local) {
      assert.deepEqual(task.planningReadOnlyPaths, [], 'a later invocation probes again instead of reusing a stale answer');
    }
  } finally {
    fs.existsSync = originalExistsSync;
    syncBuiltinESMExports();
  }

  console.log('[next-planning-path-memo] ok');
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
