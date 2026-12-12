export type RunnerArtifactMode = 'strict' | 'transition' | 'source-only';
export type RunnerArtifactPathClass = 'artifact' | 'source' | 'other';
export interface RunnerArtifactPolicy {
    readonly mode: RunnerArtifactMode;
    readonly artifact: readonly string[];
    readonly source: readonly string[];
    /** Why strict was forced, or null when the policy file was honored. */
    readonly fallbackReason: string | null;
}
export declare const RUNNER_ARTIFACT_POLICY_PATH = "docs/governance/runner-artifact-policy.json";
export declare function parseRunnerArtifactPolicy(text: string): RunnerArtifactPolicy;
export declare function loadRunnerArtifactPolicy(repoRoot: string): RunnerArtifactPolicy;
/** `**` crosses directories, `*` stays within one path segment. */
export declare function matchesPolicyGlob(pattern: string, repoRelativePath: string): boolean;
export declare function classifyRunnerPath(policy: RunnerArtifactPolicy, repoRelativePath: string): RunnerArtifactPathClass;
export type FreshnessAction = 'full-check' | 'skip-artifacts-unchanged' | 'fail-artifact-change';
/**
 * Decide what the dist-freshness validator does. Fail-closed: anything that is not an explicit, fully-known
 * non-strict PR context runs the full (strict) check.
 *  - strict, release context, or unknown base: full check.
 *  - transition: a PR that changes artifact paths must still be fresh (full check); one that does not is skipped.
 *  - source-only: a PR that changes artifact paths fails (only release-sync commits may); otherwise skipped.
 */
export declare function decideFreshnessAction(input: {
    readonly mode: RunnerArtifactMode;
    readonly releaseContext: boolean;
    readonly changedArtifactPaths: readonly string[] | null;
}): FreshnessAction;
/**
 * Whether `taskflow close --write` must demand runner publication (queue, sealed build, receipt) for a task.
 * Strict keeps the legacy rule (the caller's own runner-gate decision). Non-strict modes demand it only when
 * a deliverable is a runner artifact, i.e. release-sync work; pure source tasks are not forced to rebuild.
 */
export declare function runnerPublicationRequiredByPolicy(policy: RunnerArtifactPolicy, deliverableFiles: readonly string[], legacyRunnerGateRequired: boolean): boolean;
