// Prints and exports the CI lane for the current run: `lane=docs` or `lane=full` (to $GITHUB_OUTPUT when set).
// Usage: node --strip-types scripts/ci-classify-lane.ts --event <github event name> [--base <sha>]
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyLane, parseCiLanes } from './lib/ci-lane-classifier.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const value = (flag: string) => { const index = argv.indexOf(flag); return index >= 0 ? argv[index + 1] : undefined; };
const event = value('--event') ?? '';
const base = value('--base');

let config = null;
try { config = parseCiLanes(readFileSync(path.join(root, 'docs/governance/ci-lanes.json'), 'utf8')); } catch { config = null; }
let changed: string[] | null = null;
if (base) {
  const result = spawnSync('git', ['diff', '--name-only', `${base}...HEAD`], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (result.status === 0) changed = result.stdout.split('\n').map((line) => line.trim()).filter(Boolean);
}
const lane = classifyLane(config, event, changed);
console.log(`lane=${lane} (event=${event || 'unknown'}, changed=${changed ? changed.length : 'unknown'}, table=${config ? 'ok' : 'missing-or-invalid'})`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `lane=${lane}\n`);
