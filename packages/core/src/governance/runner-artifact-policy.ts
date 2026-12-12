// Loader for the data-driven runner artifact policy (INV-ATM-009). Fail-closed: any problem yields strict mode.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type RunnerArtifactMode = 'strict' | 'transition' | 'source-only';
export type RunnerArtifactPathClass = 'artifact' | 'source' | 'other';

export interface RunnerArtifactPolicy {
  readonly mode: RunnerArtifactMode;
  readonly artifact: readonly string[];
  readonly source: readonly string[];
  /** Why strict was forced, or null when the policy file was honored. */
  readonly fallbackReason: string | null;
}

export const RUNNER_ARTIFACT_POLICY_PATH = 'docs/governance/runner-artifact-policy.json';
const MODES: readonly string[] = ['strict', 'transition', 'source-only'];

function strictFallback(reason: string): RunnerArtifactPolicy {
  return { mode: 'strict', artifact: [], source: [], fallbackReason: reason };
}

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string' && item.length > 0);

export function parseRunnerArtifactPolicy(text: string): RunnerArtifactPolicy {
  let raw: { schemaId?: unknown; mode?: unknown; pathClasses?: { artifact?: unknown; source?: unknown } } | null;
  try { raw = JSON.parse(text); } catch { return strictFallback('policy is not valid JSON'); }
  if (!raw || raw.schemaId !== 'atm.runnerArtifactPolicy.v1') return strictFallback('unknown schemaId');
  if (typeof raw.mode !== 'string' || !MODES.includes(raw.mode)) return strictFallback(`unknown mode: ${String(raw.mode)}`);
  const classes = raw.pathClasses;
  if (!classes || !isStringList(classes.artifact) || classes.artifact.length === 0 || !isStringList(classes.source)) {
    return strictFallback('pathClasses.artifact/source invalid');
  }
  return { mode: raw.mode as RunnerArtifactMode, artifact: classes.artifact, source: classes.source, fallbackReason: null };
}

export function loadRunnerArtifactPolicy(repoRoot: string): RunnerArtifactPolicy {
  const file = path.join(repoRoot, RUNNER_ARTIFACT_POLICY_PATH);
  if (!existsSync(file)) return strictFallback('policy file missing');
  try { return parseRunnerArtifactPolicy(readFileSync(file, 'utf8')); } catch { return strictFallback('policy file unreadable'); }
}

/** `**` crosses directories, `*` stays within one path segment. */
export function matchesPolicyGlob(pattern: string, repoRelativePath: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*');
  return new RegExp(`^${escaped}$`).test(repoRelativePath.replaceAll('\\', '/'));
}

export function classifyRunnerPath(policy: RunnerArtifactPolicy, repoRelativePath: string): RunnerArtifactPathClass {
  if (policy.artifact.some((glob) => matchesPolicyGlob(glob, repoRelativePath))) return 'artifact';
  if (policy.source.some((glob) => matchesPolicyGlob(glob, repoRelativePath))) return 'source';
  return 'other';
}

export type FreshnessAction = 'full-check' | 'skip-artifacts-unchanged' | 'fail-artifact-change';

/**
 * Decide what the dist-freshness validator does. Fail-closed: anything that is not an explicit, fully-known
 * non-strict PR context runs the full (strict) check.
 *  - strict, release context, or unknown base: full check.
 *  - transition: a PR that changes artifact paths must still be fresh (full check); one that does not is skipped.
 *  - source-only: a PR that changes artifact paths fails (only release-sync commits may); otherwise skipped.
 */
export function decideFreshnessAction(input: {
  readonly mode: RunnerArtifactMode;
  readonly releaseContext: boolean;
  readonly changedArtifactPaths: readonly string[] | null;
}): FreshnessAction {
  if (input.mode === 'strict' || input.releaseContext || input.changedArtifactPaths === null) return 'full-check';
  if (input.changedArtifactPaths.length === 0) return 'skip-artifacts-unchanged';
  return input.mode === 'transition' ? 'full-check' : 'fail-artifact-change';
}

/**
 * Whether `taskflow close --write` must demand runner publication (queue, sealed build, receipt) for a task.
 * Strict keeps the legacy rule (the caller's own runner-gate decision). Non-strict modes demand it only when
 * a deliverable is a runner artifact, i.e. release-sync work; pure source tasks are not forced to rebuild.
 */
export function runnerPublicationRequiredByPolicy(
  policy: RunnerArtifactPolicy,
  deliverableFiles: readonly string[],
  legacyRunnerGateRequired: boolean
): boolean {
  if (policy.mode === 'strict') return legacyRunnerGateRequired;
  return deliverableFiles.some((file) => classifyRunnerPath(policy, file) === 'artifact');
}
