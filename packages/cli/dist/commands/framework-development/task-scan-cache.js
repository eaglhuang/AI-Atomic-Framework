/**
 * Persistent index for the cross-repository target scan.
 *
 * The cache never answers on its own: every directory and every task file it
 * names is stat'ed again, and anything that differs is read from disk. A cache
 * that is missing, damaged, expired or for another root means a full scan.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readFilesConcurrently } from './read-files-concurrently.js';
export const taskScanCachePath = '.atm/runtime/cache/task-scan-index.json';
const schemaId = 'atm.taskScanIndex.v1';
const maxAgeMs = 6 * 60 * 60 * 1000;
/** A timestamp this close to the read may hide a later write in the same tick. */
const racyWindowMs = 2000;
/** Unchanged answers are re-saved only once enough entries had to be re-read. */
const resaveAfterRereads = 20;
function digest(text) {
    return createHash('sha256').update(text).digest('hex');
}
function loadIndex(file, identity, now) {
    try {
        const [checksum, body] = readFileSync(file, 'utf8').split('\n', 2);
        if (checksum !== digest(body))
            return null;
        const parsed = JSON.parse(body);
        const age = now - parsed.createdAt;
        if (parsed.schemaId !== schemaId || parsed.identity !== identity || !(age >= 0 && age < maxAgeMs) || !parsed.sections)
            return null;
        return { createdAt: parsed.createdAt, sections: parsed.sections };
    }
    catch {
        return null;
    }
}
function statOrNull(target) {
    try {
        return statSync(target);
    }
    catch {
        return null;
    }
}
function unchanged(stats, mtimeMs, ctimeMs, readAt) {
    return stats.mtimeMs === mtimeMs && stats.ctimeMs === ctimeMs && readAt - Math.max(mtimeMs, ctimeMs) > racyWindowMs;
}
/** A runtime directory that ignores itself, so adopters with an older .gitignore stay clean. */
export function ensureSelfIgnoredDirectory(directory) {
    mkdirSync(directory, { recursive: true });
    const ignore = path.join(directory, '.gitignore');
    if (!existsSync(ignore))
        writeFileSync(ignore, '*\n', 'utf8');
}
export function openTaskScanSession(root, ignoredDirectories) {
    const now = Date.now();
    const cacheFile = path.join(root, taskScanCachePath);
    const identity = digest(JSON.stringify([path.resolve(root), [...ignoredDirectories].sort()]));
    const previous = loadIndex(cacheFile, identity, now);
    const next = { createdAt: previous?.createdAt ?? now, sections: {} };
    let changed = previous === null;
    let rereads = 0;
    return {
        scan(base, suffix, parse) {
            const key = `${path.relative(root, base)}|${suffix}`;
            const before = previous?.sections[key];
            const section = { dirs: {}, files: {} };
            next.sections[key] = section;
            const output = [];
            // Stat everything first, then read what changed in one batch.
            const found = [];
            const visitFile = (absolutePath, relative) => {
                const stats = statOrNull(absolutePath);
                const cached = before?.files[relative];
                const stale = !stats || !cached || cached[2] !== stats.size || !unchanged(stats, cached[0], cached[1], cached[3]);
                found.push({ absolutePath, relative, stats, cached, stale });
            };
            const answerFile = ({ absolutePath, relative, stats, cached, stale }, text) => {
                let entry = cached;
                if (stale || !entry) {
                    const task = parse(absolutePath, text);
                    entry = [stats?.mtimeMs ?? 0, stats?.ctimeMs ?? 0, stats?.size ?? -1, now, task.taskId, task.status, task.field, task.value];
                    rereads += 1;
                    if (!cached || cached[4] !== entry[4] || cached[5] !== entry[5] || cached[6] !== entry[6] || cached[7] !== entry[7])
                        changed = true;
                }
                section.files[relative] = entry;
                output.push({ absolutePath, taskId: entry[4], status: entry[5], field: entry[6], value: entry[7] });
            };
            const visitDirectory = (directory) => {
                const relative = path.relative(root, directory);
                const stats = statOrNull(directory);
                if (!stats)
                    return;
                const cached = before?.dirs[relative];
                let entry = cached;
                if (!entry || !unchanged(stats, entry[0], entry[1], entry[2])) {
                    let listing;
                    try {
                        listing = readdirSync(directory, { withFileTypes: true });
                    }
                    catch {
                        return;
                    }
                    const visible = listing.filter((item) => !ignoredDirectories.has(item.name));
                    entry = [stats.mtimeMs, stats.ctimeMs, now,
                        visible.filter((item) => item.isDirectory()).map((item) => item.name),
                        visible.filter((item) => item.isFile() && item.name.endsWith(suffix)).map((item) => item.name)];
                    rereads += 1;
                    if (!cached || cached[3].join('/') !== entry[3].join('/') || cached[4].join('/') !== entry[4].join('/'))
                        changed = true;
                }
                section.dirs[relative] = entry;
                // Joined by hand: path.relative per file costs more than the stat it keys.
                const prefix = relative ? relative + path.sep : '';
                const absolutePrefix = directory.endsWith(path.sep) ? directory : directory + path.sep;
                for (const name of entry[4])
                    visitFile(absolutePrefix + name, prefix + name);
                for (const name of entry[3])
                    visitDirectory(path.join(directory, name));
            };
            const baseStats = statOrNull(base);
            if (baseStats?.isDirectory())
                visitDirectory(base);
            else if (baseStats?.isFile() && base.endsWith(suffix))
                visitFile(base, path.relative(root, base));
            const contents = readFilesConcurrently(found.filter((file) => file.stale).map((file) => file.absolutePath));
            for (const file of found)
                answerFile(file, contents.get(file.absolutePath));
            return output;
        },
        save() {
            if (!changed && rereads < resaveAfterRereads)
                return;
            if (!existsSync(path.join(root, '.atm', 'runtime')))
                return;
            // Sections this run did not need stay as they were; they are re-checked when next used.
            const body = JSON.stringify({ schemaId, identity, createdAt: next.createdAt, sections: { ...previous?.sections, ...next.sections } });
            saveIndex(cacheFile, body);
        }
    };
}
// Sits under the protected `task-scan-index` prefix, so editor tools cannot write it.
export const ledgerMatchCachePath = '.atm/runtime/cache/task-scan-index.locks.json';
function loadMatches(cacheFile, identity, now) {
    try {
        const [checksum, body] = readFileSync(cacheFile, 'utf8').split('\n', 2);
        const parsed = checksum === digest(body) ? JSON.parse(body) : null;
        const age = now - (parsed?.createdAt ?? NaN);
        if (parsed?.identity === identity && age >= 0 && age < maxAgeMs && parsed.files)
            return parsed;
    }
    catch { /* no usable index: read everything */ }
    return null;
}
/** True when a command that reads the whole ledger anyway should leave a fresh index behind. */
export function ledgerIndexNeedsRefresh(root, directory) {
    if (!existsSync(path.join(root, '.atm', 'runtime')))
        return false;
    const now = Date.now();
    const current = loadMatches(path.join(root, ledgerMatchCachePath), digest(path.resolve(directory)), now);
    return current === null || now - current.createdAt > maxAgeMs / 2;
}
/**
 * Names of the top-level ledger JSON files that may match. The directory is always
 * listed and every file stat'ed; only a file proven unchanged is answered from the
 * index. Anything unreadable or unparsable is returned, so the caller opens it.
 * `rebuild` ignores the index, so every file is read again.
 */
export function listLedgerFilesMatching(root, directory, matches, rebuild = false) {
    const now = Date.now();
    const cacheFile = path.join(root, ledgerMatchCachePath);
    const identity = digest(path.resolve(directory));
    const previous = rebuild ? null : loadMatches(cacheFile, identity, now);
    const found = readdirSync(directory).filter((name) => name.endsWith('.json')).map((name) => {
        const absolutePath = path.join(directory, name);
        const stats = statOrNull(absolutePath);
        const cached = previous?.files[name];
        const stale = !stats || !cached || cached[2] !== stats.size || !unchanged(stats, cached[0], cached[1], cached[3]);
        return { name, absolutePath, stats, cached, stale };
    });
    const contents = readFilesConcurrently(found.filter((file) => file.stale).map((file) => file.absolutePath));
    const files = {};
    const output = [];
    let rereads = 0;
    let changed = previous === null;
    for (const { name, absolutePath, stats, cached, stale } of found) {
        let entry = cached;
        if (stale || !entry) {
            let matched = true;
            try {
                matched = matches(contents.get(absolutePath) ?? readFileSync(absolutePath, 'utf8'));
            }
            catch { /* let the caller decide */ }
            entry = [stats?.mtimeMs ?? 0, stats?.ctimeMs ?? 0, stats?.size ?? -1, now, matched];
            rereads += 1;
            if (!cached || cached[4] !== matched)
                changed = true;
        }
        files[name] = entry;
        if (entry[4])
            output.push(name);
    }
    if ((changed || rereads >= resaveAfterRereads) && existsSync(path.join(root, '.atm', 'runtime'))) {
        saveIndex(cacheFile, JSON.stringify({ identity, createdAt: previous?.createdAt ?? now, files }));
    }
    return output;
}
function saveIndex(cacheFile, body) {
    const temporary = `${cacheFile}.${process.pid}.tmp`;
    try {
        ensureSelfIgnoredDirectory(path.dirname(cacheFile));
        writeFileSync(temporary, `${digest(body)}\n${body}`, 'utf8');
        renameSync(temporary, cacheFile);
    }
    catch {
        // A scan that cannot be saved is only slower next time.
        rmSync(temporary, { force: true });
    }
}
