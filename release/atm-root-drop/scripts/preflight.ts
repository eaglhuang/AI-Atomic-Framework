// Runs the CI-equivalent checks that are relevant to the current diff, locally, before a PR is opened.
// Usage: node --strip-types scripts/preflight.ts [--list] [--all] [--heavy] [--base <ref>] [--json]
// The check list lives in docs/governance/preflight-checks.json (INV-ATM-009: data, not code).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchesPolicyGlob } from './lib/runner-artifact-policy.ts';

export interface PreflightCheck {
  readonly id: string;
  readonly label: string;
  readonly ciStep: string;
  readonly command: string;
  readonly appliesTo: readonly string[];
  readonly appendFiles?: readonly string[];
  readonly runEachFile?: boolean;
  readonly heavy?: boolean;
  readonly skipOnPlatforms?: readonly string[];
  readonly estimateSeconds: number;
}
export interface PreflightConfig { readonly baseRef: string; readonly checks: readonly PreflightCheck[] }
export type Selection = { readonly check: PreflightCheck; readonly status: 'run' | 'skip-not-applicable' | 'skip-heavy' | 'skip-platform' };

export function parsePreflightConfig(text: string): PreflightConfig {
  const raw = JSON.parse(text);
  if (raw?.schemaId !== 'atm.preflightChecks.v1' || typeof raw.baseRef !== 'string' || !Array.isArray(raw.checks) || raw.checks.length === 0) {
    throw new Error('preflight config: bad schemaId, baseRef or checks');
  }
  const ids = new Set<string>();
  for (const check of raw.checks) {
    const ok = typeof check?.id === 'string' && typeof check.label === 'string' && typeof check.command === 'string'
      && Array.isArray(check.appliesTo) && check.appliesTo.every((g: unknown) => typeof g === 'string') && Number.isFinite(check.estimateSeconds);
    if (!ok || ids.has(check.id)) throw new Error(`preflight config: invalid or duplicate check ${String(check?.id)}`);
    ids.add(check.id);
  }
  return raw as PreflightConfig;
}

const anyMatch = (globs: readonly string[], file: string) => globs.some((glob) => glob === '**' || matchesPolicyGlob(glob, file));

/** Fail-closed on applicability: with no known changed files nothing is assumed irrelevant, so every check is selected. */
export function selectChecks(config: PreflightConfig, changed: readonly string[], opts: { all: boolean; heavy: boolean; platform?: string }): Selection[] {
  return config.checks.map((check) => {
    const applicable = opts.all || changed.length === 0 || changed.some((file) => anyMatch(check.appliesTo, file));
    if (!applicable) return { check, status: 'skip-not-applicable' as const };
    if (opts.platform && check.skipOnPlatforms?.includes(opts.platform)) return { check, status: 'skip-platform' as const };
    if (check.heavy && !opts.heavy) return { check, status: 'skip-heavy' as const };
    return { check, status: 'run' as const };
  });
}

export function commandsFor(check: PreflightCheck, changed: readonly string[], base: string): string[] {
  const quote = (value: string) => JSON.stringify(value);
  const files = check.appendFiles ? changed.filter((file) => anyMatch(check.appendFiles!, file)) : [];
  const command = check.command.replaceAll('{base}', base);
  if (check.appendFiles && files.length === 0) return [];
  if (check.runEachFile) return files.map((file) => `${command} ${quote(file)}`);
  return [files.length > 0 ? `${command} ${files.map(quote).join(' ')}` : command];
}

function git(args: string[], cwd: string): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 << 20 });
  return result.status === 0 ? result.stdout : '';
}

function collectChanged(cwd: string, base: string): string[] {
  const names = new Set<string>();
  for (const out of [git(['diff', '--name-only', '--diff-filter=ACMR', `${base}...HEAD`], cwd), git(['diff', '--name-only', '--diff-filter=ACMR', 'HEAD'], cwd), git(['ls-files', '--others', '--exclude-standard'], cwd)]) {
    for (const line of out.split('\n')) if (line.trim()) names.add(line.trim());
  }
  return [...names].sort();
}

function main(): number {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const argv = process.argv.slice(2);
  const baseIndex = argv.indexOf('--base');
  let config: PreflightConfig;
  try { config = parsePreflightConfig(readFileSync(path.join(repo, 'docs/governance/preflight-checks.json'), 'utf8')); }
  catch (error) { console.error(`preflight: cannot load docs/governance/preflight-checks.json (${(error as Error).message})`); return 2; }
  const base = baseIndex >= 0 ? argv[baseIndex + 1] : config.baseRef;
  const changed = collectChanged(repo, base);
  const selection = selectChecks(config, changed, { all: argv.includes('--all'), heavy: argv.includes('--heavy'), platform: process.platform });
  if (argv.includes('--list')) {
    for (const { check, status } of selection) console.log(`${status.padEnd(20)} ${check.id.padEnd(24)} ~${check.estimateSeconds}s  (CI: ${check.ciStep})`);
    return 0;
  }
  console.log(`preflight: ${changed.length} changed file(s) vs ${base}`);
  const results: { id: string; outcome: string; seconds: number }[] = [];
  for (const { check, status } of selection) {
    if (status !== 'run') { results.push({ id: check.id, outcome: status === 'skip-heavy' ? 'SKIP (heavy: add --heavy)' : status === 'skip-platform' ? `SKIP (CI-only on ${process.platform}; run in CI or a Linux shell)` : 'skip (not relevant)', seconds: 0 }); continue; }
    const started = Date.now();
    const commands = commandsFor(check, changed, base);
    let ok = true;
    if (commands.length === 0) { results.push({ id: check.id, outcome: 'skip (no matching files)', seconds: 0 }); continue; }
    for (const command of commands) {
      console.log(`\n> [${check.id}] ${command}`);
      if (spawnSync(command, { cwd: repo, shell: true, stdio: 'inherit' }).status !== 0) { ok = false; break; }
    }
    results.push({ id: check.id, outcome: ok ? 'PASS' : `FAIL  -> CI step "${check.ciStep}" would fail; rerun: ${commands[0]}`, seconds: Math.round((Date.now() - started) / 1000) });
  }
  console.log('\npreflight summary');
  for (const row of results) console.log(`  ${row.id.padEnd(24)} ${row.outcome}${row.seconds ? ` (${row.seconds}s)` : ''}`);
  const failed = results.filter((row) => row.outcome.startsWith('FAIL'));
  const heavySkipped = results.some((row) => row.outcome.startsWith('SKIP (heavy') || row.outcome.startsWith('SKIP (CI-only'));
  if (failed.length > 0) { console.log(`\nNEXT: fix ${failed.map((row) => row.id).join(', ')} and rerun npm run preflight.`); return 1; }
  console.log(heavySkipped ? '\nPASS (heavy or CI-only checks skipped). If you changed packages/*/src, run npm run preflight -- --heavy where supported, otherwise rely on CI for dist freshness.' : '\nPASS. Safe to push.');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
