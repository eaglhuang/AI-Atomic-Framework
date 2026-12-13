import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { acquireCloseWindowStagedIndexLock, releaseCloseWindowStagedIndexLock } from '../../packages/cli/src/commands/tasks/close-window-lock.ts';

// Windows rejects fsync on a read-only handle with EPERM, which used to abort
// every governed close after its commit had already landed.
test('releasing the close window flushes the git index without aborting', (t) => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'atm-close-window-fsync-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd });
  writeFileSync(path.join(cwd, 'a.txt'), 'a\n');
  execFileSync('git', ['add', 'a.txt'], { cwd });
  const input = { cwd, taskId: 'TASK-FSYNC-0001', actorId: 'fixture-actor' };
  assert.equal(acquireCloseWindowStagedIndexLock({ ...input, expectedStageFiles: ['a.txt'] }).ok, true);
  const released = releaseCloseWindowStagedIndexLock({ ...input, outcome: 'committed' });
  assert.equal(released?.status, 'released');
});
