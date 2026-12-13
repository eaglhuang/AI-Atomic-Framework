import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
const projectMarker = ['.atm', 'config.json'];
function hasMarker(directory) {
    return existsSync(path.join(directory, ...projectMarker));
}
export function inspectAtmProjectRoot(startDirectory) {
    const start = path.resolve(startDirectory);
    if (hasMarker(start))
        return { status: 'at-marker', startDirectory: start, root: null, enclosingGitRoot: null };
    const topLevel = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: start, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    if (topLevel.status !== 0)
        return { status: 'no-enclosing-repo', startDirectory: start, root: null, enclosingGitRoot: null };
    const boundary = path.resolve(topLevel.stdout.trim());
    let current = start;
    while (current !== boundary && isWithin(boundary, current)) {
        current = path.dirname(current);
        if (hasMarker(current))
            return { status: 'ancestor-marker', startDirectory: start, root: current, enclosingGitRoot: boundary };
    }
    // The start directory is the work tree root itself: nothing was crossed.
    if (sameDirectory(start, boundary))
        return { status: 'no-enclosing-repo', startDirectory: start, root: null, enclosingGitRoot: null };
    return { status: 'no-marker-in-enclosing-repo', startDirectory: start, root: null, enclosingGitRoot: boundary };
}
export function resolveAtmProjectRoot(startDirectory) {
    return inspectAtmProjectRoot(startDirectory).root;
}
function isWithin(parent, child) {
    const relative = path.relative(parent, child);
    return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}
function sameDirectory(left, right) {
    const normalize = (value) => (process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value));
    return normalize(left) === normalize(right);
}
export function describeProjectRootNotice(resolution, effectiveDirectory) {
    if (resolution.status === 'ancestor-marker' && resolution.root) {
        return {
            level: 'info',
            code: 'ATM_PROJECT_ROOT_REDIRECTED',
            text: `ATM ran from the nearest ancestor that carries .atm/config.json (${resolution.root}) instead of ${resolution.startDirectory}.`,
            data: { startDirectory: resolution.startDirectory, projectRoot: resolution.root, enclosingGitRoot: resolution.enclosingGitRoot, marker: '.atm/config.json' }
        };
    }
    if (resolution.status === 'no-marker-in-enclosing-repo') {
        return {
            level: 'warn',
            code: 'ATM_PROJECT_ROOT_UNRESOLVED',
            text: `No ATM project marker (.atm/config.json) was found between ${resolution.startDirectory} and its enclosing Git repository ${resolution.enclosingGitRoot}. ATM stays in ${effectiveDirectory} and does not adopt the enclosing repository.`,
            data: { startDirectory: resolution.startDirectory, effectiveDirectory, enclosingGitRoot: resolution.enclosingGitRoot, marker: '.atm/config.json', fallback: 'run-in-place' }
        };
    }
    return null;
}
let pendingNotice = null;
/** Return the notice recorded for this invocation once, then clear it. */
export function takeProjectRootNotice() {
    const notice = pendingNotice;
    pendingNotice = null;
    return notice;
}
/**
 * Apply the project-root redirect for a CLI invocation. Only redirects when the
 * invocation left the directory implicit (no `--cwd`) or pointed `--cwd` at
 * the process directory itself (`--cwd .`, as many printed commands do).
 * Install-style commands target the directory they are run in by design, so
 * they are never redirected. An explicit, different `--cwd` is always
 * respected; it only records the unresolved notice when it sits inside an
 * enclosing repository that carries no ATM marker on the way up.
 */
const installCommands = new Set(['init', 'bootstrap', 'setup', 'self-host-alpha']);
export function applyProjectRootRedirect(argv) {
    pendingNotice = null;
    if (installCommands.has(argv[0] ?? ''))
        return null;
    const cwdIndex = argv.indexOf('--cwd');
    const explicit = cwdIndex >= 0 ? argv[cwdIndex + 1] : undefined;
    const explicitElsewhere = explicit !== undefined && path.resolve(explicit) !== path.resolve(process.cwd());
    const target = explicitElsewhere ? path.resolve(explicit) : process.cwd();
    const resolution = inspectAtmProjectRoot(target);
    if (explicitElsewhere || !resolution.root) {
        pendingNotice = resolution.status === 'no-marker-in-enclosing-repo' ? describeProjectRootNotice(resolution, target) : null;
        return null;
    }
    pendingNotice = describeProjectRootNotice(resolution, resolution.root);
    process.chdir(resolution.root);
    return resolution.root;
}
