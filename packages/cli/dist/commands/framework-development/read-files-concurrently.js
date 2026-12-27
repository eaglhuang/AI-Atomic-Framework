/**
 * Bulk file reads for a cold index. Opening ten thousand task files one by one
 * is mostly waiting, so a large batch is read on worker threads.
 *
 * This only fetches bytes. A file that is not delivered (unreadable, or a worker
 * that failed or stalled) is simply absent from the result, and the caller reads
 * it itself.
 */
import { availableParallelism } from 'node:os';
import { MessageChannel, receiveMessageOnPort, Worker } from 'node:worker_threads';
export const concurrentReadThreshold = 256;
const chunkSize = 128;
/** No chunk arriving for this long means the workers are not coming back. */
const stallMs = 5000;
const workerSource = `
const { workerData: { files, chunkSize, port, progress } } = require('node:worker_threads');
const { readFileSync } = require('node:fs');
for (let start = 0; start < files.length; start += chunkSize) {
  port.postMessage(files.slice(start, start + chunkSize).map((file) => {
    try { return [file, readFileSync(file, 'utf8')]; } catch { return [file, null]; }
  }));
  Atomics.add(progress, 0, 1);
  Atomics.notify(progress, 0);
}
`;
export function readFilesConcurrently(files) {
    const contents = new Map();
    if (files.length < concurrentReadThreshold)
        return contents;
    const count = Math.min(8, Math.max(2, availableParallelism()));
    const progress = new Int32Array(new SharedArrayBuffer(4));
    const workers = [];
    const ports = [];
    let expected = 0;
    try {
        for (let index = 0; index < count; index += 1) {
            const share = files.filter((_, position) => position % count === index);
            const { port1, port2 } = new MessageChannel();
            const worker = new Worker(workerSource, { eval: true, execArgv: [], workerData: { files: share, chunkSize, port: port2, progress }, transferList: [port2] });
            // A worker error is already covered: its files stay missing and are read by the caller.
            worker.on('error', () => undefined);
            worker.unref();
            workers.push(worker);
            ports.push(port1);
            expected += Math.ceil(share.length / chunkSize);
        }
        for (let done = 0; done < expected; done = Atomics.load(progress, 0)) {
            if (Atomics.wait(progress, 0, done, stallMs) === 'timed-out')
                break;
        }
        for (const port of ports) {
            for (let received = receiveMessageOnPort(port); received; received = receiveMessageOnPort(port)) {
                for (const [file, text] of received.message)
                    if (text !== null)
                        contents.set(file, text);
            }
        }
    }
    catch {
        // No threads here: every file is read by the caller, only slower.
    }
    finally {
        for (const port of ports)
            port.close();
        for (const worker of workers)
            void worker.terminate();
    }
    return contents;
}
