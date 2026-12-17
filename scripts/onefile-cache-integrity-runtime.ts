import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

// Hashes are embedded in the launcher, not trusted from the writable cache.
export function renderCacheIntegrityRuntime(payloadFiles: any[]): string {
  const digest = createHash('sha256');
  for (const file of payloadFiles) {
    const data = Buffer.from(file.dataBase64, 'base64');
    digest.update(JSON.stringify([file.path, data.length])).update(data);
  }
  const expected = digest.digest('hex');
  const encoded = gzipSync(JSON.stringify(payloadFiles.map(file => file.path))).toString('base64');
  return `const cacheFilePaths = JSON.parse(gunzipSync(Buffer.from(${JSON.stringify(encoded)}, 'base64')).toString('utf8'));
function isExtractedRootReady(cacheRoot) {
  try {
    const marker = JSON.parse(readFileSync(path.join(cacheRoot, '.payload-ready.json'), 'utf8'));
    if (marker.payloadSha256 !== payloadSha256) return false;
    const digest = createHash('sha256');
    for (const relativePath of cacheFilePaths) {
      const target = resolveFilePath(cacheRoot, relativePath);
      const info = lstatSync(target);
      if (!info.isFile() || info.isSymbolicLink()) return false;
      const data = readFileSync(target);
      digest.update(JSON.stringify([relativePath, data.length])).update(data);
    }
    return digest.digest('hex') === ${JSON.stringify(expected)};
  } catch {
    return false;
  }
}
import { promises as fsPromises } from 'node:fs';
// Warm path: same checks and the same ordered digest as isExtractedRootReady; only the file reads run concurrently
// (reading ~2k small files one by one dominates warm start on Windows). Any failure means not ready.
async function isExtractedRootReadyParallel(cacheRoot) {
  try {
    const marker = JSON.parse(readFileSync(path.join(cacheRoot, '.payload-ready.json'), 'utf8'));
    if (marker.payloadSha256 !== payloadSha256) return false;
    const targets = cacheFilePaths.map((relativePath) => ({ relativePath, target: resolveFilePath(cacheRoot, relativePath) }));
    const contents = new Array(targets.length);
    let cursor = 0;
    const worker = async () => {
      for (;;) {
        const index = cursor++;
        if (index >= targets.length) return;
        const info = await fsPromises.lstat(targets[index].target);
        if (!info.isFile() || info.isSymbolicLink()) throw new Error('not a regular file');
        contents[index] = await fsPromises.readFile(targets[index].target);
      }
    };
    await Promise.all(Array.from({ length: 32 }, worker));
    const digest = createHash('sha256');
    for (let index = 0; index < targets.length; index += 1) {
      digest.update(JSON.stringify([targets[index].relativePath, contents[index].length])).update(contents[index]);
    }
    return digest.digest('hex') === ${JSON.stringify(expected)};
  } catch {
    return false;
  }
}`;
}
