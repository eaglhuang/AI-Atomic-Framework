import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyLane, parseCiLanes } from '../../scripts/lib/ci-lane-classifier.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const config = parseCiLanes(readFileSync(path.join(root, 'docs/governance/ci-lanes.json'), 'utf8'));
assert.ok(config, 'committed ci-lanes.json must parse');
const lane = (files: string[] | null, event = 'pull_request') => classifyLane(config, event, files);

assert.equal(lane(['docs/governance/x.md']), 'docs');
assert.equal(lane(['README.md', 'docs/a/b/c.md']), 'docs');
assert.equal(lane(['docs/governance/atm-bug-and-optimization-backlog.items/ATM-BUG-1.json']), 'docs');
// Any code, workflow, script, test, schema, skill, or unlisted JSON takes the full lane.
for (const file of ['packages/cli/src/a.ts', '.github/workflows/ci.yml', 'scripts/a.ts', 'tests/cli/a.test.ts', 'schemas/a.json', '.agents/skills/x/SKILL.md', 'docs/governance/runner-artifact-policy.json', 'package.json', 'AGENTS.md', 'docs/ERROR_CODES.md', 'docs/governance/ci-lanes.json']) {
  assert.equal(lane([file]), 'full', file);
}
// One non-docs file poisons a mixed change.
assert.equal(lane(['docs/a.md', 'scripts/a.ts']), 'full');
// Fail-closed inputs.
assert.equal(lane([]), 'full');
assert.equal(lane(null), 'full');
assert.equal(lane(['docs/a.md'], 'push'), 'full');
assert.equal(lane(['docs/a.md'], 'schedule'), 'full');
assert.equal(classifyLane(null, 'pull_request', ['docs/a.md']), 'full');
for (const bad of ['', '{', '{"schemaId":"atm.ciLanes.v1","defaultLane":"docs","docs":{"allow":["*.md"],"deny":[]}}', '{"schemaId":"atm.ciLanes.v1","defaultLane":"full","docs":{"allow":[],"deny":[]}}']) {
  assert.equal(parseCiLanes(bad), null, bad);
}
console.log('ci-lane-classifier ok');
