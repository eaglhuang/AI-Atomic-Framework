// Pure CI lane classification (INV-ATM-009: the allow/deny tables live in docs/governance/ci-lanes.json).
// Fail-closed: only an explicit, fully-matching docs change returns 'docs'; every other input returns 'full'.
import { matchesPolicyGlob } from './runner-artifact-policy.ts';

export type CiLane = 'docs' | 'full';
export interface CiLanesConfig { readonly allow: readonly string[]; readonly deny: readonly string[] }

export function parseCiLanes(text: string): CiLanesConfig | null {
  try {
    const raw = JSON.parse(text);
    const ok = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string' && item.length > 0);
    if (raw?.schemaId !== 'atm.ciLanes.v1' || raw.defaultLane !== 'full' || !ok(raw.docs?.allow) || !ok(raw.docs?.deny) || raw.docs.allow.length === 0) return null;
    return { allow: raw.docs.allow, deny: raw.docs.deny };
  } catch { return null; }
}

export function classifyLane(config: CiLanesConfig | null, event: string, changedFiles: readonly string[] | null): CiLane {
  if (!config || event !== 'pull_request' || !changedFiles || changedFiles.length === 0) return 'full';
  const docsOnly = changedFiles.every((file) => config.allow.some((glob) => matchesPolicyGlob(glob, file)) && !config.deny.some((glob) => matchesPolicyGlob(glob, file)));
  return docsOnly ? 'docs' : 'full';
}
