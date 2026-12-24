import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
// Wall-clock cost of the gates a session waits on. Only time, command name and seconds.
export const COMMAND_TIMING_RELATIVE_PATH = '.atm/runtime/telemetry/command-timing.jsonl';
const MAX_BYTES = 1024 * 1024;
export function timedCommandName(commandName, argv) {
    const action = argv.find((value) => !value.startsWith('-'))?.toLowerCase();
    if (commandName === 'next')
        return argv.includes('--claim') ? 'next --claim' : 'next';
    if (commandName === 'tasks' && action === 'audit')
        return argv.includes('--changed-only') ? 'tasks audit --changed-only' : 'tasks audit';
    if (commandName === 'tasks' && action === 'claim')
        return 'tasks claim';
    if (commandName === 'git' && action === 'commit')
        return 'git commit';
    if (commandName === 'framework-mode' && action === 'claim')
        return 'framework-mode claim';
    return null;
}
// process.uptime() includes startup and module loading, which the caller also waits for.
export function recordCommandTiming(cwd, commandName, argv, seconds = process.uptime()) {
    const command = timedCommandName(commandName, argv);
    if (!command || !existsSync(path.join(cwd, '.atm', 'runtime')))
        return;
    try {
        const file = path.join(cwd, COMMAND_TIMING_RELATIVE_PATH);
        mkdirSync(path.dirname(file), { recursive: true });
        // Keep the newer half once the log is large, so hook runs cannot grow it forever.
        if (existsSync(file) && statSync(file).size > MAX_BYTES) {
            const lines = readFileSync(file, 'utf8').split('\n');
            writeFileSync(file, lines.slice(Math.floor(lines.length / 2)).join('\n'), 'utf8');
        }
        appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), command, seconds: Math.round(seconds * 1000) / 1000 })}\n`, 'utf8');
    }
    catch {
        // Timing is diagnostic only and must never fail the command it measures.
    }
}
