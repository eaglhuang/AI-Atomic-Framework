# ATM Quick Start

This guide runs the first ATM smoke path on the official npm route.

## 1. Install

```bash
npm install
```

## 2. Build And Check Signals

```bash
npm run packages:list
npm run build
npm run typecheck
npm run lint
```

`npm run build` now refreshes both `packages/*/dist` and the portable release bundle under `release/atm-root-drop/`.

## 2a. Try The Root-Drop Release Bundle

```bash
node release/atm-root-drop/atm.mjs next --json
```

## 2b. Try The One-File Release

```bash
node release/atm-onefile/atm.mjs next --json
```

This is the single-file embedded runtime path (no sibling bundle directory required).

## 3. Run The Example Smokes

```bash
npm --workspace @ai-atomic-framework/example-hello-world test
npm --workspace @ai-atomic-framework/example-legacy-strangler-minimal test
node --strip-types examples/agent-onboarding-flow/run.ts
node atm.mjs validate --spec examples/hello-world/atoms/hello-world.atom.json
```

## 4. Run The First Validation Set

```bash
npm test
npm run validate:examples
node atm.mjs self-host-alpha --verify --json
```

## 5. Ask ATM What Is Next

```bash
node atm.mjs doctor --json
# Before user-requested work: route the request itself.
node atm.mjs next --prompt "<current user prompt>" --json
# Orientation only, when there is no user request yet.
node atm.mjs next --json
```

In a repository that already has task cards, `next --json` without a prompt answers `prompt-required` (`ATM_NEXT_PROMPT_REQUIRED_FOR_TASK_ROUTING`); that is expected, not a failure. Re-run with `--prompt`.

Use `npm run validate:quick` for the lightest smoke lane. When you want `quick` to follow the files you actually touched, run `npm run validate:quick:changed`. Use `npm run validate:standard` for the broader governance suite before push or CI when you need wider confidence, and `npm run validate:full` for the heaviest release-grade sweep.

When several agents share one machine, serialize heavy runs with `node atm.mjs resource-lock run --name heavy --actor <actor> --timeout 1800 -- npm run validate:full`; a busy lock returns a queue ticket and stale locks are taken over automatically.

The validator runner now reads the unified test catalog and reports two extra machine-readable views:

- `selection`: which catalog-backed validator families were actually selected for this run, including `catalogSchemaId` and `duplicateDedupeKeys`.
- `performance.familyHotspots`, `performance.slowestEntries`, and `performance.optimizationCandidates`: which families or individual entries dominate runtime or exceed budget, so slow lanes can be narrowed or consolidated instead of silently growing forever.
