/**
 * Tell subagents of one conversation apart at the pre-tool gate.
 *
 * Editor hook payloads carry `agent_id` only for calls made inside a subagent,
 * and lock records know only the self-declared actor. The hook therefore binds
 * (session, actor) to the subagent whose call claims as that actor. The first
 * binding wins while the actor still holds a lock, so a sibling cannot adopt it.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureSelfIgnoredDirectory } from '../framework-development/task-scan-cache.js';
export const agentClaimBindingDirectory = '.atm/runtime/agent-claim-bindings';
export function readHookAgentIdentity(payload) {
    const record = payload && typeof payload === 'object' ? payload : {};
    const text = (value) => typeof value === 'string' && value.trim() ? value.trim() : null;
    return { sessionId: text(record.session_id), agentId: text(record.agent_id) };
}
function bindingPath(cwd, sessionId, actorId) {
    const key = createHash('sha256').update(`${sessionId}\n${actorId}`).digest('hex').slice(0, 32);
    return path.join(cwd, agentClaimBindingDirectory, `${key}.json`);
}
function readBinding(cwd, sessionId, actorId) {
    try {
        return JSON.parse(fs.readFileSync(bindingPath(cwd, sessionId, actorId), 'utf8'));
    }
    catch {
        return null;
    }
}
/**
 * Who a hook call is, for telemetry only. No permission decision may read this:
 * an actor that is not in the environment or bound to a claim stays visibly unregistered.
 */
export function attributeHookIdentity(cwd, identity) {
    const { sessionId, agentId } = identity;
    const declared = process.env.ATM_ACTOR_ID ?? process.env.ATM_COMMIT_ACTOR_ID;
    if (declared)
        return { ...identity, actorId: declared };
    if (!sessionId)
        return { ...identity, actorId: null };
    const bound = agentId ? boundActorId(cwd, sessionId, agentId) : null;
    return { ...identity, actorId: bound ?? `unregistered:${sessionId.slice(0, 8)}${agentId ? `/${agentId.slice(0, 12)}` : ''}` };
}
function boundActorId(cwd, sessionId, agentId) {
    const directory = path.join(cwd, agentClaimBindingDirectory);
    let names;
    try {
        names = fs.readdirSync(directory);
    }
    catch {
        return null;
    }
    const actors = new Set();
    for (const name of names) {
        try {
            const binding = JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
            if (binding.sessionId === sessionId && binding.agentId === agentId)
                actors.add(binding.actorId);
        }
        catch { /* a damaged binding names nobody */ }
    }
    return actors.size === 1 ? [...actors][0] : null;
}
/** Record which agent claims as which actor, from the claim command itself. */
export function recordAgentClaimBinding(cwd, identity, command, activeLocks) {
    const { sessionId, agentId } = identity;
    if (!sessionId || !command || !/\batm(\.dev)?\.mjs\b/.test(command) || !/(^|\s)(--claim|claim)(\s|$)/.test(command))
        return;
    const actorId = /(?:^|\s)--actor(?:\s+|=)["']?([^\s"';|&]+)/.exec(command)?.[1];
    if (!actorId || activeLocks.some((lock) => lock.actorId === actorId) && readBinding(cwd, sessionId, actorId))
        return;
    const target = bindingPath(cwd, sessionId, actorId);
    fs.rmSync(target, { force: true });
    if (!agentId)
        return;
    ensureSelfIgnoredDirectory(path.dirname(target));
    try {
        fs.writeFileSync(target, `${JSON.stringify({ sessionId, actorId, agentId })}\n`, { encoding: 'utf8', flag: 'wx' });
    }
    catch (error) {
        if (error.code !== 'EEXIST')
            throw error;
    }
}
/** Files a subagent is writing that only a sibling subagent's lock covers. */
export function findSiblingAgentLockConflicts(input) {
    const { sessionId, agentId } = input.identity;
    if (!sessionId || !agentId)
        return { files: [], taskIds: [] };
    const bound = input.locks.map((lock) => ({ lock, owner: readBinding(input.cwd, sessionId, lock.actorId)?.agentId ?? null }));
    const mine = bound.filter((entry) => entry.owner === agentId);
    const siblings = bound.filter((entry) => entry.owner !== null && entry.owner !== agentId);
    const files = input.files.filter((file) => siblings.some((entry) => input.covers(file, entry.lock.allowedFiles))
        && !mine.some((entry) => input.covers(file, entry.lock.allowedFiles)));
    return { files, taskIds: siblings.filter((entry) => files.some((file) => input.covers(file, entry.lock.allowedFiles))).map((entry) => entry.lock.taskId) };
}
/*
 * A CLI process receives no hook payload. Just before a claim or commit command
 * runs, the hook notes which subagent is about to run it, and the CLI reads that
 * note. The command itself is never rewritten, so permission rules see exactly
 * what the model asked for. Only actors written literally in the command are
 * announced; anything else behaves as if there were no announcement.
 */
const invocationMaxAgeMs = 10 * 60 * 1000;
/** Literal actors of an ATM command that can change a claim or the history. */
export function mutatingCommandActors(command) {
    if (!command || !/\batm(\.dev)?\.mjs\b/.test(command)
        || !/(^|\s)(--claim|claim|commit|close|release|abandon|checkpoint|scope|takeover|handoff)(\s|$)/.test(command))
        return [];
    const actors = command.matchAll(/(?:--actor(?:\s+|=)|ATM_ACTOR_ID\s*=\s*)["']?([^\s"';|&]+)/g);
    return [...new Set([...actors].map((match) => match[1]))];
}
/** Actors among these that hold a lock and were claimed by another subagent of this session. */
export function findSiblingActors(cwd, identity, actors, locks) {
    const { sessionId, agentId } = identity;
    if (!sessionId || !agentId)
        return [];
    return actors.filter((actorId) => {
        const owner = readBinding(cwd, sessionId, actorId)?.agentId;
        return Boolean(owner) && owner !== agentId && locks.some((lock) => lock.actorId === actorId);
    });
}
function invocationPath(cwd, actorId) {
    const key = createHash('sha256').update(actorId).digest('hex').slice(0, 32);
    return path.join(cwd, agentClaimBindingDirectory, 'invocations', `${key}.json`);
}
/** The newest call wins; a call from the main conversation withdraws the note. */
export function announceAgentInvocation(cwd, identity, actors) {
    const { sessionId, agentId } = identity;
    for (const actorId of actors) {
        const target = invocationPath(cwd, actorId);
        try {
            if (!sessionId || !agentId) {
                fs.rmSync(target, { force: true });
                continue;
            }
            ensureSelfIgnoredDirectory(path.join(cwd, agentClaimBindingDirectory));
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, `${JSON.stringify({ sessionId, actorId, agentId, at: Date.now() })}\n`, 'utf8');
        }
        catch { /* without a note the CLI behaves as it did before */ }
    }
}
/** The subagent the hook announced for this actor's command in this conversation, if any. */
export function readInvokingAgent(cwd, actorId) {
    const sessionId = process.env.CLAUDE_CODE_SESSION_ID?.trim() || null;
    const none = { sessionId, agentId: null };
    if (!sessionId)
        return none;
    try {
        const note = JSON.parse(fs.readFileSync(invocationPath(cwd, actorId), 'utf8'));
        const age = Date.now() - note.at;
        return note.sessionId === sessionId && note.actorId === actorId && age >= 0 && age < invocationMaxAgeMs ? { sessionId, agentId: note.agentId } : none;
    }
    catch {
        return none;
    }
}
