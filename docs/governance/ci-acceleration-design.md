# Design: Faster Product CI (fast lane, sharding, cache)

Status: Proposed. Design and measurements only; no workflow change is made by this document.
Companion to `source-only-pr-runner-rebuild-design.md` (which removes the per-PR sealed rebuild).

## 1. Measured baseline

Source: GitHub Actions step timings of two successful pull_request runs of `ci.yml` (run ids 48984001878 and 49001575496, ubuntu-latest, 2026-12-12). Values are seconds, rounded; the two runs agree within a few percent.

| Job | Step | s |
|---|---|---|
| Product CI (total 1026) | Checkout (fetch-depth 0, filter blob:none) | 69-73 |
| | Clean install (npm ci, cache hit) | 3 |
| | Build (--validation-only) | 97 |
| | Committed CLI dist is fresh | 47-49 |
| | Typecheck | 17 |
| | CLI test sweep | 560 |
| | Full test (npm test) | 164 |
| | Clean-install packed CLI smoke + Workspace package smoke | 27 + 27 |
| ATM Dogfood (total 712) | Checkout | 59-64 |
| | Typecheck / Lint | 18 / 33 |
| | Test (npm test) | 164-199 |
| | Validate Standard | 276-374 |

Other workflows (neutrality, sandbox, dependency scan) finish in about one minute. Branch protection currently requires exactly one status context: `Product CI`.

Findings:
1. The wall-clock critical path is Product CI (about 17 min). The CLI test sweep alone is 560 s (55 percent of the job) and runs as one sequential job.
2. `npm test` and `typecheck` run in both Product CI and ATM Dogfood (about 180 s and 17 s duplicated). It costs runner minutes, not wall time, because the jobs run in parallel.
3. `npm ci` is already effectively cached (3 s). The npm download cache is not the bottleneck. Checkout (about 70 s) is: it fetches full commit history because the sweep asserts commit reachability.
4. Build (97 s) plus freshness (48 s) is about 145 s per PR that exists only to enforce the sealed-rebuild rule; it disappears for source-only PRs once the other design reaches `source-only` mode.

## 2. Proposal 1: change-scope fast lane

Add a first job `classify` that reads a data table `docs/governance/ci-lanes.json` (INV-ATM-009: no path literals in the workflow) and outputs `lane=full|docs`. All existing jobs keep running with the same names; their expensive steps get `if: needs.classify.outputs.lane == 'full'`. A skipped step still lets the job finish green, so required check names never go pending (a workflow-level `paths-ignore` would, and is not used).

Rules (conservative, fail-closed):
- `docs` lane only if every changed file matches the docs allowlist (`docs/**` and root `*.md`, excluding any `*.json` under `docs/governance/` that code reads, such as runner-artifact-policy.json and preflight-checks.json).
- Any change under `packages/**`, `scripts/**`, `.github/**`, `schemas/**`, `templates/**`, `tests/**`, `.agents/**`, `integrations/**`, root manifests, or any path not in the table: `full`.
- Classifier error, missing table, unreadable diff, or a push to main: `full`.
- The docs lane still runs the cheap guards: encoding, neutrality, backlog projection, product-lane contract, `atm doctor`, `tasks audit`.

Expected saving: docs-only PRs from about 17 min to about 4-5 min (checkout + install + guards). Risk: a docs file read by code is misclassified; mitigated by the JSON exclusion above and a test that the allowlist and denylist do not overlap. Skills under `.agents/skills/**` stay in `full` because they must stay in sync with `templates/skills/**`; a skills-only lane is an owner decision.

## 3. Proposal 2: shard the CLI test sweep

`scripts/run-cli-test-sweep.ts` already has a config (concurrency, serial list, quarantine). Add `--shard i/n`, assigning tests deterministically (stable sort, round-robin by index; serial-listed tests all go to shard 1). Split Product CI into jobs:
- `product-ci-core`: build, freshness, typecheck, lint, projections, contract, full test, smokes.
- `product-ci-sweep` matrix `shard: [1,2,3]`: checkout, install, build, then `--shard`.
- `Product CI` (the required name): an aggregator job with `needs: [core, sweep]`, `if: always()`, that fails unless every needed job succeeded. The required context name is unchanged; matrix jobs appear as additional non-required checks.

Expected: sweep from 560 s to about 190 s per shard, plus about 4 min fixed cost per shard that runs in parallel with the core job. Critical path drops from about 17 min to about 9-10 min (core job: 70 + 100 + 48 + 17 + 164 + 54 and similar, about 8 min). Cost: about 3 extra runner jobs per PR (each repeats checkout and build). Risks: (a) tests that depend on each other's side effects (the existing serial list covers known cases; sharding must keep the dirty-worktree check per shard); (b) an aggregator that treats `skipped` as success; it must require `success` explicitly; (c) flaky timing-based tests; shard assignment is deterministic so failures reproduce.

## 4. Proposal 3: cache and duplication

- Keep `setup-node` npm cache (already effective).
- Remove the duplicated `npm test` and `typecheck` from ATM Dogfood, or from Product CI, whichever job the owner prefers to keep as authoritative; saves about 3 min of runner time per PR and no wall time. Required names are unaffected.
- Optional later: cache the validation-only build output keyed by hash of `packages/**` and the lockfile; low value because most PRs change those inputs.
- Checkout: replace `fetch-depth: 0` by a deepened fetch only in the sweep shards that assert ancestry; potential 40-50 s on the other jobs. Needs a test audit first.

## 5. Order, rollback, and what stays unchanged

1. `ci-lanes.json` + classifier + tests + docs-lane `if:` conditions (one PR).
2. Sweep `--shard` option + tests (scripts only).
3. Workflow split with aggregator, measured on the PR itself (before/after step times posted in the PR).
4. Duplicate-step removal (owner choice).

Rollback for each step is a revert; the aggregator keeps the required context name stable throughout. The workflow change itself is a `.github/**` change and so always runs the full lane. Validation for step 3: confirm the aggregator is red when any shard is red, skipped, or cancelled.

## 6. Decisions needed from the owner

- Whether a skills-only lane is wanted (more saving, needs a skill/template sync validator in the light lane).
- Which job keeps the authoritative `npm test`/typecheck.
- Whether adding three shard jobs per PR is acceptable runner cost for roughly 7-8 minutes of wall time.
