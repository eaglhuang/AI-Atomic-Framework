import assert from 'node:assert/strict';

import { FSYNC_TOLERATED_ERROR_CODES, fsyncBestEffort } from '../fsync-best-effort.ts';

function failing(code: string) {
  return () => {
    const error = new Error(`${code}: simulated`) as NodeJS.ErrnoException;
    error.code = code;
    throw error;
  };
}

// success path reports a real flush
assert.equal(fsyncBestEffort(0, () => undefined), true);

// every tolerated code is downgraded, not thrown
for (const code of FSYNC_TOLERATED_ERROR_CODES) {
  assert.equal(fsyncBestEffort(0, failing(code)), false, code);
}
assert.ok(FSYNC_TOLERATED_ERROR_CODES.includes('EPERM'));

// genuine write failures still surface
for (const code of ['EIO', 'ENOSPC', 'EBADF']) {
  assert.throws(() => fsyncBestEffort(0, failing(code)), (error: NodeJS.ErrnoException) => error.code === code);
}

// errors without a code are never swallowed
assert.throws(() => fsyncBestEffort(0, () => { throw new Error('boom'); }), /boom/);

console.log('fsync-best-effort tests passed');
