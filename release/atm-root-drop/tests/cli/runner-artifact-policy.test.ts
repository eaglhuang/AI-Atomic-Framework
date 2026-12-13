import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { classifyRunnerPath, loadRunnerArtifactPolicy, parseRunnerArtifactPolicy, runnerPublicationRequiredByPolicy } from '../../scripts/lib/runner-artifact-policy.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// The committed policy defaults to strict so behavior is unchanged until the owner flips it.
const committed = loadRunnerArtifactPolicy(root);
assert.equal(committed.mode, 'strict');
assert.equal(committed.fallbackReason, null);
assert.equal(classifyRunnerPath(committed, 'packages/cli/dist/atm.js'), 'artifact');
assert.equal(classifyRunnerPath(committed, 'release/atm-onefile/atm.mjs'), 'artifact');
assert.equal(classifyRunnerPath(committed, 'packages/cli/src/commands/next/runner-mode.ts'), 'source');
assert.equal(classifyRunnerPath(committed, 'docs/README.md'), 'other');

// Fail-closed: every malformed input falls back to strict with a reason.
for (const bad of ['', '{', 'null', '{"schemaId":"x"}',
  '{"schemaId":"atm.runnerArtifactPolicy.v1","mode":"yolo","pathClasses":{"artifact":["a"],"source":[]}}',
  '{"schemaId":"atm.runnerArtifactPolicy.v1","mode":"source-only","pathClasses":{"artifact":[],"source":[]}}']) {
  const parsed = parseRunnerArtifactPolicy(bad);
  assert.equal(parsed.mode, 'strict', `bad policy must fall back to strict: ${bad}`);
  assert.ok(parsed.fallbackReason);
}
assert.equal(loadRunnerArtifactPolicy(path.join(root, 'nonexistent-dir')).mode, 'strict');

// A valid non-strict policy is honored by the parser.
const ok = parseRunnerArtifactPolicy('{"schemaId":"atm.runnerArtifactPolicy.v1","mode":"transition","pathClasses":{"artifact":["out/**"],"source":["src/*.ts"]}}');
assert.equal(ok.mode, 'transition');
assert.equal(classifyRunnerPath(ok, 'src/a.ts'), 'source');
assert.equal(classifyRunnerPath(ok, 'src/sub/a.ts'), 'other');

// The schema file and the committed policy agree on the mode enum.
const schema = JSON.parse(readFileSync(path.join(root, 'schemas/governance/runner-artifact-policy.schema.json'), 'utf8'));
assert.ok(schema.properties.mode.enum.includes(committed.mode));
// taskflow close publication requirement: strict defers to the legacy gate; non-strict only demands it for artifact deliverables.
const srcOnly = ['packages/cli/src/a.ts'];
const withArtifact = ['packages/cli/src/a.ts', 'release/atm-onefile/atm.mjs'];
assert.equal(runnerPublicationRequiredByPolicy(committed, srcOnly, true), true);
assert.equal(runnerPublicationRequiredByPolicy(committed, srcOnly, false), false);
for (const mode of ['transition', 'source-only']) {
  const policy = parseRunnerArtifactPolicy(JSON.stringify({ schemaId: 'atm.runnerArtifactPolicy.v1', specVersion: '0.1.0', mode, pathClasses: { artifact: ['release/**', 'packages/cli/dist/**'], source: ['packages/*/src/**'] } }));
  assert.equal(policy.mode, mode);
  assert.equal(runnerPublicationRequiredByPolicy(policy, srcOnly, true), false, 'source-only task must not force a rebuild');
  assert.equal(runnerPublicationRequiredByPolicy(policy, withArtifact, false), true, 'artifact deliverable still requires publication');
}
// Fail-closed: a broken policy behaves like strict, including for publication.
assert.equal(runnerPublicationRequiredByPolicy(parseRunnerArtifactPolicy('{'), srcOnly, true), true);
console.log('runner-artifact-policy ok');
