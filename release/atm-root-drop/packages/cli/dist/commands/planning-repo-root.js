import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseJsonText, relativePathFrom } from './shared.js';
import { PLANNING_ROOT_RELATIVE_SUFFIX, resolveCandidatePlanningRoots, selectPlanningRoot, hasValidSeriesRegistry } from './next/planning-root-preference.js';
import { resolvePlanningRootScopedOnce } from './planning-root-resolution-cache.js';
export { resetPlanningRootResolutionCache } from './planning-root-resolution-cache.js';
export const PLANNING_REPO_ROOT_ENV = 'ATM_PLANNING_REPO_ROOT';
const PLANNING_ROOT_DOC_PREFIX = `${PLANNING_ROOT_RELATIVE_SUFFIX.replace(/\\/g, '/')}/`;
export function isPlanningRootDocStoredPath(storedPath) {
    const normalized = normalizeStoredPlanningPath(storedPath);
    return normalized === PLANNING_ROOT_RELATIVE_SUFFIX.replace(/\\/g, '/')
        || normalized.startsWith(PLANNING_ROOT_DOC_PREFIX);
}
function toPlanningRootRelativeFromDocPath(storedPath) {
    const normalized = normalizeStoredPlanningPath(storedPath);
    if (!isPlanningRootDocStoredPath(normalized))
        return null;
    if (normalized === PLANNING_ROOT_RELATIVE_SUFFIX.replace(/\\/g, '/'))
        return '';
    return normalized.slice(PLANNING_ROOT_DOC_PREFIX.length);
}
const TARGET_REPO_ROOT_PREFIXES = [
    '.atm/',
    '.github/',
    '.claude/',
    '.cursor/',
    '.gemini/',
    'atomic_workbench/',
    'examples/',
    'fixtures/',
    'integrations/',
    'packages/',
    'pipelines/',
    'release/',
    'schemas/',
    'scripts/',
    'src/',
    'specs/',
    'templates/',
    'tests/'
];
export function looksLikePlanningRootRelativePath(storedPath) {
    const normalized = normalizeStoredPlanningPath(storedPath);
    if (!normalized || normalized.startsWith('../'))
        return false;
    if (TARGET_REPO_ROOT_PREFIXES.some((prefix) => normalized.startsWith(prefix)))
        return false;
    if (normalized.startsWith('docs/'))
        return false;
    return normalized.includes('/');
}
export function readPlanningRootEnv() {
    const raw = process.env[PLANNING_REPO_ROOT_ENV]?.trim();
    if (!raw)
        return null;
    return path.resolve(raw);
}
export function readConfiguredPlanningRoots(cwd) {
    const configPath = path.join(cwd, '.atm', 'config.json');
    if (!existsSync(configPath))
        return [];
    try {
        const parsed = parseJsonText(readFileSync(configPath, 'utf8'));
        const taskLedger = parsed.taskLedger && typeof parsed.taskLedger === 'object' && !Array.isArray(parsed.taskLedger)
            ? parsed.taskLedger
            : {};
        return readStringArray(taskLedger.planningRoots
            ?? taskLedger.externalPlanningRoots
            ?? taskLedger.planningRepoRoot
            ?? taskLedger.planning_repo_root);
    }
    catch {
        return [];
    }
}
// ATM-GOV-0353: this resolution is pure in (cwd, planning-root env, .atm/config.json)
// but costs ~3.75ms, and the `next` route asks for it once per declared scope path
// per routable task. Memoize it rather than teaching every caller to.
export function resolvePlanningRepoRootConfig(cwd) {
    return resolvePlanningRootScopedOnce(cwd, 'planningRepoRootConfig', () => computePlanningRepoRootConfig(cwd));
}
function computePlanningRepoRootConfig(cwd) {
    const envRoot = readPlanningRootEnv();
    const configRoots = readConfiguredPlanningRoots(cwd);
    const resolvedConfigRoots = uniqueSorted([
        ...(envRoot && existsSync(envRoot) ? [envRoot] : []),
        ...configRoots.map((entry) => path.isAbsolute(entry) ? entry : path.resolve(cwd, entry))
            .filter((entry) => existsSync(entry))
    ]);
    const candidateResolution = resolveCandidatePlanningRoots(cwd, {
        configuredRoots: configRoots
    });
    const effectiveRoots = uniqueSorted([
        ...resolvedConfigRoots,
        ...candidateResolution.roots
    ]);
    const selection = selectPlanningRoot(cwd, {
        configuredRoots: configRoots
    });
    const canonicalRoot = selection.resolvedRoots.length === 1 ? selection.resolvedRoots[0] : null;
    const registeredRoots = effectiveRoots.filter((root) => hasValidSeriesRegistry(root));
    return {
        envRoot,
        configRoots,
        resolvedConfigRoots,
        candidateResolution,
        effectiveRoots,
        registeredRoots,
        canonicalRoot
    };
}
export function toStoredPlanningPath(cwd, absolutePath) {
    const normalizedAbsolute = path.resolve(absolutePath);
    const config = resolvePlanningRepoRootConfig(cwd);
    for (const planningRoot of config.effectiveRoots) {
        const resolvedRoot = path.resolve(planningRoot);
        if (normalizedAbsolute === resolvedRoot || normalizedAbsolute.startsWith(`${resolvedRoot}${path.sep}`)) {
            return normalizeStoredPlanningPath(path.relative(resolvedRoot, normalizedAbsolute));
        }
    }
    return normalizeStoredPlanningPath(relativePathFrom(cwd, normalizedAbsolute));
}
export function resolveStoredPlanningPath(cwd, storedPath) {
    const normalizedStored = normalizeStoredPlanningPath(storedPath);
    if (!normalizedStored) {
        return {
            storedPath: normalizedStored,
            absolutePath: cwd,
            planningRoot: null,
            planningRelativePath: null,
            isExternalPlanning: false
        };
    }
    const config = resolvePlanningRepoRootConfig(cwd);
    const legacyExternal = normalizedStored.startsWith('../');
    const docRelative = toPlanningRootRelativeFromDocPath(normalizedStored);
    const repoLocalAbsolute = path.isAbsolute(normalizedStored)
        ? path.resolve(normalizedStored)
        : path.resolve(cwd, normalizedStored);
    let absolutePath = path.isAbsolute(normalizedStored)
        ? path.resolve(normalizedStored)
        : path.resolve(cwd, normalizedStored);
    if (docRelative !== null) {
        // Prefer an existing repo-local docs mirror over external planning roots when the
        // caller explicitly points at a concrete docs/... file inside the current repo.
        if (existsSync(repoLocalAbsolute)) {
            return {
                storedPath: normalizedStored,
                absolutePath: repoLocalAbsolute,
                planningRoot: null,
                planningRelativePath: null,
                isExternalPlanning: false
            };
        }
        const candidateRoots = Array.from(new Set([
            ...(config.canonicalRoot ? [config.canonicalRoot] : []),
            ...config.registeredRoots,
            ...config.effectiveRoots
        ]));
        for (const planningRoot of candidateRoots) {
            const candidate = docRelative
                ? path.resolve(planningRoot, docRelative)
                : path.resolve(planningRoot);
            absolutePath = candidate;
            return {
                storedPath: normalizedStored,
                absolutePath,
                planningRoot: path.resolve(planningRoot),
                planningRelativePath: normalizeStoredPlanningPath(docRelative || '.'),
                isExternalPlanning: true
            };
        }
        return {
            storedPath: normalizedStored,
            absolutePath: path.resolve(cwd, normalizedStored),
            planningRoot: null,
            planningRelativePath: docRelative,
            isExternalPlanning: true
        };
    }
    // A concrete target file wins over an ambiguous legacy planning-relative
    // name. Adopter directory names are not a framework-owned allowlist.
    if (!legacyExternal && !path.isAbsolute(normalizedStored) && isPathUnderDirectory(cwd, repoLocalAbsolute) && existsSync(repoLocalAbsolute)) {
        return {
            storedPath: normalizedStored,
            absolutePath: repoLocalAbsolute,
            planningRoot: null,
            planningRelativePath: null,
            isExternalPlanning: false
        };
    }
    if (!legacyExternal && !path.isAbsolute(normalizedStored)) {
        for (const planningRoot of config.effectiveRoots) {
            const candidate = path.resolve(planningRoot, normalizedStored);
            if (existsSync(candidate)) {
                absolutePath = candidate;
                break;
            }
        }
    }
    for (const planningRoot of config.effectiveRoots) {
        const resolvedRoot = path.resolve(planningRoot);
        if (absolutePath === resolvedRoot || absolutePath.startsWith(`${resolvedRoot}${path.sep}`)) {
            return {
                storedPath: normalizedStored,
                absolutePath,
                planningRoot: resolvedRoot,
                planningRelativePath: normalizeStoredPlanningPath(path.relative(resolvedRoot, absolutePath)),
                isExternalPlanning: !isPathUnderDirectory(cwd, absolutePath)
            };
        }
    }
    return {
        storedPath: normalizedStored,
        absolutePath,
        planningRoot: null,
        planningRelativePath: null,
        isExternalPlanning: legacyExternal || !isPathUnderDirectory(cwd, absolutePath)
    };
}
/**
 * Resolving a stored path probes the filesystem, and queue inspection asks about
 * the same paths over and over. The memo lives only as long as the caller holds
 * the resolver (one invocation); there is no module-level cache.
 */
export function createStoredPlanningPathResolver(cwd) {
    const memo = new Map();
    return (storedPath) => {
        let resolution = memo.get(storedPath);
        if (!resolution) {
            resolution = resolveStoredPlanningPath(cwd, storedPath);
            memo.set(storedPath, resolution);
        }
        return resolution;
    };
}
export function isExternalPlanningStoredPath(cwd, storedPath) {
    return resolveStoredPlanningPath(cwd, storedPath).isExternalPlanning;
}
export function normalizeStoredPlanningPathForIdentity(cwd, storedPath) {
    const resolved = resolveStoredPlanningPath(cwd, storedPath);
    if (resolved.planningRelativePath)
        return resolved.planningRelativePath;
    return resolved.storedPath;
}
export function resolvePlanningPathFromStored(cwd, storedPath) {
    if (!storedPath) {
        return { repoRoot: null, relativePath: null, reason: 'planning mirror path is unavailable' };
    }
    const resolved = resolveStoredPlanningPath(cwd, storedPath);
    const repoRoot = findGitRoot(resolved.absolutePath);
    if (!repoRoot) {
        return {
            repoRoot: null,
            relativePath: null,
            reason: `no git repository found for planning path ${storedPath}`
        };
    }
    return {
        repoRoot,
        relativePath: normalizeStoredPlanningPath(path.relative(repoRoot, resolved.absolutePath)),
        reason: null
    };
}
export function resolvePlanAbsoluteFromStored(cwd, storedPath) {
    return resolveStoredPlanningPath(cwd, storedPath).absolutePath;
}
export function buildPlanningRootMissingDiagnostic(cwd) {
    const exampleRoot = path.join('..', 'planning-repo', PLANNING_ROOT_RELATIVE_SUFFIX.replace(/\\/g, '/'));
    const suggestedConfig = {
        taskLedger: {
            planningRoots: [exampleRoot]
        }
    };
    const suggestedEnv = `${PLANNING_REPO_ROOT_ENV}=${path.join('..', 'planning-repo', PLANNING_ROOT_RELATIVE_SUFFIX.replace(/\\/g, '/'))}`;
    return {
        code: 'ATM_PLANNING_ROOT_MISSING',
        detail: 'Cross-repo planning is configured, but ATM could not resolve a planning root from environment or .atm/config.json.',
        suggestedEnv,
        suggestedConfig,
        requiredCommand: `Set ${PLANNING_REPO_ROOT_ENV} or add taskLedger.planningRoots in .atm/config.json, then retry.`
    };
}
export function shouldReportPlanningRootMissing(input) {
    if (!input.taskScopeMentioned || input.matchedTaskCount > 0)
        return null;
    const mentionsExternalPlanning = input.mentionedPlanPaths.some((entry) => entry.includes('ai_atomic_framework'))
        || Boolean(input.userPrompt && /ai[-_\s]?atomic[-_\s]?framework|planning repo|planning root/i.test(input.userPrompt));
    if (!mentionsExternalPlanning)
        return null;
    const config = resolvePlanningRepoRootConfig(input.cwd);
    if (config.resolvedConfigRoots.length > 0)
        return null;
    return buildPlanningRootMissingDiagnostic(input.cwd);
}
function isPathUnderDirectory(root, target) {
    const resolvedRoot = path.resolve(root);
    const resolvedTarget = path.resolve(target);
    return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`);
}
function findGitRoot(startPath) {
    let current = path.resolve(startPath);
    const leaf = path.basename(current);
    const startIsFile = existsSync(current) && !current.endsWith(path.sep) && leaf.includes('.');
    if (startIsFile)
        current = path.dirname(current);
    while (true) {
        if (existsSync(path.join(current, '.git')))
            return current;
        const parent = path.dirname(current);
        if (parent === current)
            return null;
        current = parent;
    }
}
function normalizeStoredPlanningPath(value) {
    return value.replace(/\\/g, '/').replace(/^\.\//, '').trim();
}
function readStringArray(value) {
    if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed ? [trimmed] : [];
    }
    if (!Array.isArray(value))
        return [];
    return value.filter((entry) => typeof entry === 'string' && entry.trim().length > 0);
}
function uniqueSorted(values) {
    return Array.from(new Set(values)).sort((left, right) => left.localeCompare(right));
}
