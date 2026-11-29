import { fsyncSync } from 'node:fs';

// Error codes that mean "this host or sandbox does not allow flushing this file
// descriptor" rather than "the write failed". Windows sandboxes commonly deny
// FlushFileBuffers with EPERM. The atomic rename that follows remains the
// durability contract, so these are downgraded; any other code (EIO, ENOSPC, ...)
// still surfaces.
export const FSYNC_TOLERATED_ERROR_CODES: readonly string[] = ['EPERM', 'EINVAL', 'ENOTSUP', 'ENOSYS'];

export function fsyncBestEffort(fd: number, flush: (fd: number) => void = fsyncSync): boolean {
  try {
    flush(fd);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (typeof code === 'string' && FSYNC_TOLERATED_ERROR_CODES.includes(code)) return false;
    throw error;
  }
}
