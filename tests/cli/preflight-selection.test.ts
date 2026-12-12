import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandsFor, parsePreflightConfig, selectChecks } from '../../scripts/preflight.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const config = parsePreflightConfig(readFileSync(path.join(root, 'docs/governance/preflight-checks.json'), 'utf8'));
const run = (changed: string[], opts = { all: false, heavy: false }) =>
  Object.fromEntries(selectChecks(config, changed, opts).map((s) => [s.check.id, s.status]));

// Docs-only change: no typecheck/lint/tests; neutrality and encoding still run.
const docs = run(['docs/governance/x.md']);
assert.equal(docs.typecheck, 'skip-not-applicable');
assert.equal(docs['lint-changed'], 'skip-not-applicable');
assert.equal(docs.neutrality, 'run');
assert.equal(docs['governance-projections'], 'run');
assert.equal(docs.encoding, 'run');

// Source change: typecheck and lint run, dist-freshness is heavy and skipped unless --heavy.
const src = run(['packages/cli/src/a.ts']);
assert.equal(src.typecheck, 'run');
assert.equal(src['dist-freshness'], 'skip-heavy');
assert.equal(run(['packages/cli/src/a.ts'], { all: false, heavy: true })['dist-freshness'], 'run');

// Platform-restricted checks are reported as CI-only, even with --heavy.
assert.equal(Object.fromEntries(selectChecks(config, ['packages/cli/src/a.ts'], { all: false, heavy: true, platform: 'win32' }).map((s) => [s.check.id, s.status]))['dist-freshness'], 'skip-platform');
assert.equal(Object.fromEntries(selectChecks(config, ['packages/cli/src/a.ts'], { all: false, heavy: true, platform: 'linux' }).map((s) => [s.check.id, s.status]))['dist-freshness'], 'run');

// .github changes are never treated as docs-only.
assert.equal(run(['.github/workflows/ci.yml'])['ci-product-lane'], 'run');

// Fail-closed: unknown diff selects every non-heavy check; --all ignores applicability.
assert.equal(run([]).typecheck, 'run');
assert.equal(run(['docs/x.md'], { all: true, heavy: false }).typecheck, 'run');

// Command building.
const lint = config.checks.find((c) => c.id === 'lint-changed')!;
assert.deepEqual(commandsFor(lint, ['docs/x.md'], 'origin/main'), []);
assert.match(commandsFor(lint, ['scripts/a.ts', 'docs/x.md'], 'origin/main')[0], /^npx eslint "scripts\/a\.ts"$/);
const tests = config.checks.find((c) => c.id === 'changed-tests')!;
assert.equal(commandsFor(tests, ['tests/cli/a.test.ts', 'tests/cli/b.test.ts'], 'origin/main').length, 2);
assert.match(commandsFor(config.checks.find((c) => c.id === 'dist-freshness')!, [], 'origin/main')[0], /--base origin\/main$/);

// A broken config is rejected.
assert.throws(() => parsePreflightConfig('{"schemaId":"atm.preflightChecks.v1","baseRef":"x","checks":[]}'));
console.log('preflight-selection ok');
