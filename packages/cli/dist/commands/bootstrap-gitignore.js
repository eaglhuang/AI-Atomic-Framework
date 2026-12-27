import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const startMarker = '# ATM runtime state (managed by ATM bootstrap):start';
const endMarker = '# ATM runtime state (managed by ATM bootstrap):end';
// The per-machine runtime and session outputs the ATM framework repository
// ignores. .atm/history/** stays tracked (tasks, events, evidence are the
// durable governance record governed commits stage) except the transient
// task-import reports. Without them an adopter's first `git status` lists
// locks, telemetry and session files as untracked work.
export const adopterRuntimeIgnorePatterns = [
    '.atm/runtime/telemetry/',
    '.atm/runtime/guidance/',
    '.atm/runtime/cache/',
    '.atm/runtime/agent-claim-bindings/',
    '.atm/runtime/locks/',
    '.atm/runtime/emergency/',
    '.atm/runtime/current-task.json',
    '.atm/runtime/batch-run.json',
    '.atm/runtime/batch-runs/',
    '.atm/runtime/identity/',
    '.atm/runtime/sessions/',
    '.atm/runtime/task-intent.json',
    '.atm/runtime/task-queues/',
    '.atm/runtime/quickfix-lock.json',
    '.atm/runtime/validator-cache/',
    '.atm/runtime/validator-runs/',
    '.atm/runtime/validation-receipts/',
    '.atm/runtime/evidence-ledger/',
    '.atm/runtime/incidents/',
    '.atm/runtime/write-broker.registry.json',
    '.atm/runtime/file-heat.json',
    '.atm/runtime/git-commit-attempts/',
    // Per-claim lanes, close transactions and broker queues appear during a
    // normal task claim and close.
    '.atm/runtime/lane-sessions/',
    '.atm/runtime/close-transactions/',
    '.atm/runtime/broker-intents/',
    '.atm/runtime/broker-shared-surface-freezes.json',
    '.atm/runtime/broker-shared-surface-queues.json',
    // Rewritten on every command; a tracked copy leaves the worktree dirty.
    '.atm/runtime/version-cache.json',
    // ATM classifies task-import reports as transient (auto-clean-safe);
    // the framework repository ignores .atm/history/reports/ as well.
    '.atm/history/reports/task-import/',
    // Guidance sessions and the welcome lineage are rewritten during ordinary
    // next/close/welcome and must not leave a fresh adopter worktree dirty.
    '.atm/history/guidance/',
    '.atm/runtime/welcome.lineage.json',
    '.atm-temp/',
    // create-atm installs the ATM CLI into the project; an unignored
    // node_modules turns the first `git add -A` into a dependency commit
    // (and fails on Windows long paths).
    'node_modules/'
];
export function ensureAdopterGitignore(cwd) {
    if (isFrameworkRepository(cwd))
        return { status: 'framework-repository' };
    const gitignorePath = path.join(cwd, '.gitignore');
    const current = existsSync(gitignorePath) ? readFileSync(gitignorePath, 'utf8') : '';
    const eol = current.includes('\r\n') ? '\r\n' : '\n';
    if (current.includes(startMarker) && current.includes(endMarker)) {
        const lines = new Set(current.split(/\r?\n/));
        const missing = adopterRuntimeIgnorePatterns.filter((pattern) => !lines.has(pattern));
        if (missing.length === 0)
            return { status: 'existing', path: '.gitignore' };
        writeFileSync(gitignorePath, current.replace(endMarker, `${missing.join(eol)}${eol}${endMarker}`), 'utf8');
        return { status: 'updated', path: '.gitignore' };
    }
    const block = [startMarker, ...adopterRuntimeIgnorePatterns, endMarker].join(eol);
    const separator = current.length === 0 ? '' : current.endsWith('\n') ? eol : eol + eol;
    writeFileSync(gitignorePath, `${current}${separator}${block}${eol}`, 'utf8');
    return { status: current.length === 0 ? 'created' : 'appended', path: '.gitignore' };
}
function isFrameworkRepository(cwd) {
    try {
        return JSON.parse(readFileSync(path.join(cwd, 'package.json'), 'utf8')).name === 'ai-atomic-framework';
    }
    catch {
        return false;
    }
}
const attributesStartMarker = '# ATM generated files (managed by ATM bootstrap):start';
const attributesEndMarker = '# ATM generated files (managed by ATM bootstrap):end';
// ATM writes LF files. On Windows with core.autocrlf the first `git add -A`
// otherwise prints one "LF will be replaced by CRLF" warning per generated file.
export const adopterEolAttributePatterns = [
    '.atm/** text eol=lf',
    '.claude/** text eol=lf',
    '.agents/** text eol=lf',
    '.cursor/** text eol=lf',
    '.github/instructions/** text eol=lf',
    '.gemini/** text eol=lf',
    'AGENTS.md text eol=lf',
    'GEMINI.md text eol=lf',
    'atm.mjs text eol=lf',
    'taskflow.profile.json text eol=lf'
];
export function ensureAdopterGitattributes(cwd) {
    if (isFrameworkRepository(cwd))
        return { status: 'framework-repository' };
    const attributesPath = path.join(cwd, '.gitattributes');
    const current = existsSync(attributesPath) ? readFileSync(attributesPath, 'utf8') : '';
    if (current.includes(attributesStartMarker))
        return { status: 'existing', path: '.gitattributes' };
    const eol = current.includes('\r\n') ? '\r\n' : '\n';
    const block = [attributesStartMarker, ...adopterEolAttributePatterns, attributesEndMarker].join(eol);
    const separator = current.length === 0 ? '' : current.endsWith('\n') ? eol : eol + eol;
    writeFileSync(attributesPath, `${current}${separator}${block}${eol}`, 'utf8');
    return { status: current.length === 0 ? 'created' : 'appended', path: '.gitattributes' };
}
