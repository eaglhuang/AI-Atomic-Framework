export declare const FSYNC_TOLERATED_ERROR_CODES: readonly string[];
export declare function fsyncBestEffort(fd: number, flush?: (fd: number) => void): boolean;
