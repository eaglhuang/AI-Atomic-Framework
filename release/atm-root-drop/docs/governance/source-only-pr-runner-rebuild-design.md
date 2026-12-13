# Design: Source-Only PRs, Release-Time Runner Rebuild

Status: Proposed (implementation authorized by the owner on 2026-12-12 via the framework-mode quickfix channel; this document is the contract the implementation PRs follow).
Scope: how and when the committed runner artifacts (`packages/cli/dist/**`, `release/atm-onefile/**`, `release/atm-root-drop/**`) are rebuilt. It does not change task, scope, ownership, or evidence rules.

## 1. Problem

The frozen runner (`node atm.mjs`) is the committed artifact `release/atm-onefile/atm.mjs`, plus `packages/cli/dist/**` and the root-drop mirror (about 8.8k tracked files). Today every PR that touches `packages/*/src` must also commit a sealed rebuild of those artifacts:

1. `npm run validate:cli-dist-freshness` (Product CI) rebuilds `packages/cli/dist` in a detached worktree and fails on any byte-level difference with the committed dist.
2. The runner source seal (`verifyRunnerSourceSeal`, surfaced by `inspectRunnerSourceDrift`) makes `node atm.mjs next/doctor` report `ATM_RUNNER_SYNC_REQUIRED` once sources change without a rebuild.
3. The runner-sync admission gate and the framework-mode claim serialize the rebuild through a single queue head (one steward at a time, `broker runner-sync enqueue`), because the rebuild rewrites shared files.

Consequences: a sealed rebuild costs 35-60 minutes per PR, PRs must merge strictly one after another (each rebuild invalidates the next PR's seal), and every PR diff carries thousands of generated files.

## 2. Target rule

PRs change **sources only** and run against the **existing committed runner**. Artifacts are rebuilt and committed only in a dedicated **release-sync commit** (at release time, or on demand by a steward).

PR-time guarantees move from "committed artifact equals fresh build of this commit" to "source builds, passes tests, and the committed runner still works as the bootstrap".

## 3. Changes
### 3.1 `validate:cli-dist-freshness`
Add a mode switch (data-driven, in a policy file such as `docs/governance/runner-artifact-policy.json`, not hard-coded):

- `pr` mode (default on `pull_request` events): do not require dist equality with the PR head. Instead (a) build from source in CI (already done by `npm run build -- --validation-only`) and (b) verify the committed artifacts are internally consistent with the **recorded baseline seal** (the seal digest stored by the last release-sync commit is unchanged, i.e. no PR modified the artifacts by hand). Any PR that touches artifact paths without being a release-sync commit fails.
- `release` mode (push to `main` tagged for release, and `release/*` branches): current behavior, unchanged (fresh rebuild must equal committed dist). Rollback is switching the policy mode value back to `strict`.

### 3.2 Runner-sync gate and framework-mode claim
- Policy table (data) lists which path classes are "source" (PR may change), "artifact" (only release-sync commits may change), and "seal-baseline". INV-ATM-009: no path or actor literals in code.
- `ATM_RUNNER_SYNC_REQUIRED` stays advisory during PRs (it already is a warning in `next`/`doctor`); it becomes blocking only for the release-sync commit and for adopter-facing publication.
- Framework-mode claim for source changes no longer requires a runner-sync queue head; it keeps all scope, ownership, TTL and evidence checks. The queue-head requirement applies only to the release-sync lane, which stays single-writer.
- Compatibility period: with policy `transition`, both flows are accepted. A PR that still carries a sealed rebuild passes; a source-only PR also passes. Strict (old) mode remains selectable.

### 3.3 Release-sync lane
One steward-owned, queued job per release: `ATM_RETAIN_RELEASE_ARTIFACTS=1 npm run build`, stage only the artifact paths, commit with the baseline-seal update, CI in `release` mode must pass, then tag. This is the existing procedure, run once per release instead of once per PR.

## 4. Fail-closed guarantees
- Policy file missing, unparsable, or unknown mode: treated as `strict` (old behavior).
- Artifact paths changed in a non-release-sync PR: CI fails.
- Source-only mode never skips build, typecheck, lint, tests, or the ATM dogfood gates; only the artifact-equality check moves to release time.
- Scope, ownership, evidence, and claim TTL checks are untouched.

## 5. Frozen-runner bootstrap risk

Risk: a PR changes CLI source in a way that the committed (older) runner cannot govern (for example a new task-ledger schema), so `node atm.mjs` breaks while the PR is open, and a bad release-sync could brick the only governance entry point.

Mitigations:
- Test (added in the implementation PR): in a source-only PR checkout the CI runs `node atm.mjs doctor --json` and `node atm.mjs tasks audit --json` with the committed runner and asserts exit 0 (the existing ATM Dogfood job already does this; it must stay required).
- Source-first `node atm.dev.mjs` remains available for source-level validation.
- The release-sync commit is validated by the CI `release` mode and by running the freshly built runner (`doctor`) before merge.
- Changes that alter ledger or protocol formats must keep the previous runner readable (a compatibility rule already implied by INV-ATM-008) or must ship as a release-sync boundary PR.

## 6. Rollback

1. Set the policy mode back to `strict` (one data change); old freshness and queue behavior return immediately.
2. Revert the release-sync commit; no rebuild is needed, the old artifacts are in git history.

## 7. Impact on invariants

- INV-ATM-008 (broker tickets, not refusals): runner-sync contention disappears for ordinary PRs; the release-sync lane keeps the broker ticket model, so the single-writer exception remains the only serialized surface.
- INV-ATM-009 (data-driven, no hard-coded policy): path classes, modes and the seal baseline live in a policy file with a schema and a validator.
- INV-ATM-010 (single canonical worktree, compose-first): generated artifacts are written only by the release-sync steward; PR authors no longer write shared generated files, which reduces compose conflicts.

## 8. Migration (small PRs, one at a time)

1. Policy file + schema + loader, default `strict` (no behavior change).
2. `validate:cli-dist-freshness` mode support and tests (still `strict`).
3. Admission/claim path honoring policy, tests for strict, transition, source-only.
4. Release-sync lane command/docs; bootstrap-risk test in CI.
5. Flip default to `transition`, observe a few PRs, then `source-only`.

Estimated saving: 35-60 min per PR plus the serial-merge constraint; the 16 min Product CI remains.

## 9. Decisions needed from the owner

- When to flip from `transition` to `source-only` as the default.
- Whether adopter-facing npm publish stays tied to the release-sync commit only (recommended).
