#!/usr/bin/env node
import { readRuntimeBuildIdentity } from './commands/shared/runtime-build-identity.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordCommandGateTelemetry } from './commands/setup/telemetry.js';
export { recordCommandGateTelemetry } from './telemetry/command-gate.js';
import { getCommandSpec, listCommandSpecs } from './commands/command-specs.js';
import { createFirstRunContract, resolveFirstRunRuntime, rootHelpSubcommand } from './commands/first-run.js';
import { applyLaneSessionFlagFromArgv } from './commands/shared/lane-session-flag.js';
import { withUnsupportedOptionHints } from './commands/shared/usage-error-hints.js';
import { attachClaimShareTouch, touchClaimShareForCommand } from './commands/shared/claim-share-touch.js';
import { applyOutputProjectionFlagsFromArgv, CliError, enrichCommandResult, makeHelpResult, makeResult, message, readFrameworkVersion, writeResult } from './commands/shared.js';
import { checkStartupKnownBadVersion, isKnownBadReadOnlyCommand } from './startup-known-bad.js';
import { checkStartupIntegrity, resolveBundledIntegrityRoot } from './startup-integrity.js';
import { inspectRunnerSourceDrift } from './commands/framework-development/closure-packet-schema.js';
import { describeRunnerMode } from './commands/next/runner-mode.js';
import { applyProjectRootRedirect } from './commands/shared/project-root.js';
// Command modules load on first use so a hook or other short command does not
// pay module-load cost for the whole command surface.
function lazyRunner(load, exportName) {
    return async (argv) => (await load())[exportName](argv);
}
export const cliCommandRunners = {
    atomize: lazyRunner(() => import('./commands/atomize.js'), 'runAtomize'),
    'atm-chart': lazyRunner(() => import('./commands/atm-chart.js'), 'runATMChart'),
    baseline: lazyRunner(() => import('./commands/baseline.js'), 'runBaseline'),
    batch: lazyRunner(() => import('./commands/batch.js'), 'runBatch'),
    bootstrap: lazyRunner(() => import('./commands/bootstrap-entry.js'), 'runBootstrap'),
    setup: lazyRunner(() => import('./commands/setup.js'), 'runSetup'),
    budget: lazyRunner(() => import('./commands/budget.js'), 'runBudget'),
    candidates: lazyRunner(() => import('./commands/candidates.js'), 'runCandidates'),
    create: lazyRunner(() => import('./commands/create.js'), 'runCreate'),
    'create-map': lazyRunner(() => import('./commands/create-map.js'), 'runCreateMap'),
    doctor: lazyRunner(() => import('./commands/doctor.js'), 'runDoctor'),
    emergency: lazyRunner(() => import('./commands/emergency.js'), 'runEmergency'),
    explain: lazyRunner(() => import('./commands/explain.js'), 'runExplain'),
    experience: lazyRunner(() => import('./commands/experience.js'), 'runExperience'),
    evidence: lazyRunner(() => import('./commands/evidence.js'), 'runEvidence'),
    'framework-mode': lazyRunner(() => import('./commands/framework-development.js'), 'runFrameworkMode'),
    git: lazyRunner(() => import('./commands/git-governance.js'), 'runAtmGit'),
    guard: lazyRunner(() => import('./commands/guard.js'), 'runGuard'),
    hook: lazyRunner(() => import('./commands/hook.js'), 'runHook'),
    guide: lazyRunner(() => import('./commands/guide.js'), 'runGuide'),
    handoff: lazyRunner(() => import('./commands/handoff.js'), 'runHandoff'),
    init: lazyRunner(() => import('./commands/init.js'), 'runInit'),
    'internal-release': lazyRunner(() => import('./commands/internal-release.js'), 'runInternalRelease'),
    charter: lazyRunner(() => import('./commands/charter.js'), 'runCharter'),
    'git-hooks': lazyRunner(() => import('./commands/hook.js'), 'runGitHooks'),
    integration: lazyRunner(() => import('./commands/integration.js'), 'runIntegration'),
    lane: lazyRunner(() => import('./commands/lane.js'), 'runLane'),
    lock: lazyRunner(() => import('./commands/lock.js'), 'runLock'),
    next: lazyRunner(() => import('./commands/next.js'), 'runNext'),
    orient: lazyRunner(() => import('./commands/orient.js'), 'runOrient'),
    plan: lazyRunner(() => import('./commands/plan.js'), 'runPlan'),
    police: lazyRunner(() => import('./commands/police.js'), 'runPolice'),
    quickfix: lazyRunner(() => import('./commands/quickfix.js'), 'runQuickfix'),
    residue: lazyRunner(() => import('./commands/residue.js'), 'runResidue'),
    'self-host-alpha': lazyRunner(() => import('./commands/self-host-alpha.js'), 'runSelfHostAlphaAsync'),
    spec: lazyRunner(() => import('./commands/spec.js'), 'runSpec'),
    start: lazyRunner(() => import('./commands/start.js'), 'runStart'),
    status: lazyRunner(() => import('./commands/status.js'), 'runStatus'),
    tasks: lazyRunner(() => import('./commands/tasks.js'), 'runTasks'),
    upgrade: lazyRunner(() => import('./commands/upgrade.js'), 'runUpgrade'),
    telemetry: lazyRunner(() => import('./commands/telemetry.js'), 'runTelemetry'),
    team: lazyRunner(() => import('./commands/team.js'), 'runTeam'),
    test: lazyRunner(() => import('./commands/test.js'), 'runTestAsync'),
    validate: lazyRunner(() => import('./commands/validate.js'), 'runValidate'),
    verify: lazyRunner(() => import('./commands/verify.js'), 'runVerify'),
    welcome: lazyRunner(() => import('./commands/welcome.js'), 'runWelcome'),
    registry: lazyRunner(() => import('./commands/registry.js'), 'runRegistry'),
    'registry-diff': lazyRunner(() => import('./commands/registry-diff.js'), 'runRegistryDiff'),
    'replacement-lane': lazyRunner(() => import('./commands/replacement-lane.js'), 'runReplacementLane'),
    rollback: lazyRunner(() => import('./commands/rollback.js'), 'runRollback'),
    review: lazyRunner(() => import('./commands/review.js'), 'runReview'),
    'review-advisory': lazyRunner(() => import('./commands/review-advisory.js'), 'runReviewAdvisory'),
    migrate: lazyRunner(() => import('./commands/migrate.js'), 'runMigrate'),
    'agent-pack': lazyRunner(() => import('./commands/agent-pack.js'), 'runAgentPack'),
    actor: lazyRunner(() => import('./commands/actor.js'), 'runActor'),
    'atom-ref': lazyRunner(() => import('./commands/atom-ref.js'), 'runAtomRef'),
    'atom-capsule': lazyRunner(() => import('./commands/atom-capsule.js'), 'runAtomCapsule'),
    'map-capsule': lazyRunner(() => import('./commands/map-capsule.js'), 'runMapCapsule'),
    rescue: lazyRunner(() => import('./commands/rescue.js'), 'runRescue'),
    daemon: lazyRunner(() => import('./commands/daemon.js'), 'runDaemon'),
    cache: lazyRunner(() => import('./commands/cache.js'), 'runCache'),
    cleanup: lazyRunner(() => import('./commands/cleanup/index.js'), 'runCleanup'),
    'resource-lock': lazyRunner(() => import('./commands/resource-lock/index.js'), 'runResourceLock'),
    'health-report': lazyRunner(() => import('./commands/health-report.js'), 'runHealthReport'),
    identity: lazyRunner(() => import('./commands/identity.js'), 'runIdentity'),
    taskflow: lazyRunner(() => import('./commands/taskflow.js'), 'runTaskflow'),
    'task-view': lazyRunner(() => import('./commands/task-view.js'), 'runTaskView'),
    broker: lazyRunner(() => import('./commands/broker.js'), 'runBroker'),
    route: lazyRunner(() => import('./commands/route.js'), 'runRoute'),
    'write-ticket': lazyRunner(() => import('./commands/write-ticket.js'), 'runWriteTicket')
};
export async function runCli(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
    argv = applyLaneSessionFlagFromArgv(argv);
    applyOutputProjectionFlagsFromArgv(argv);
    applyProjectRootRedirect(argv);
    const [commandName, ...rawCommandArgs] = argv;
    const outputFormat = selectOutputFormat(argv, io);
    const commandArgs = commandName === 'setup' ? rawCommandArgs : stripFormatFlags(rawCommandArgs);
    if (!commandName || commandName === '--help' || commandName === '--json' || commandName === '--pretty') {
        const result = enrichCommandResult(createGlobalHelpResult(process.cwd(), rawCommandArgs));
        writeResult(result, io.stdout, outputFormat);
        return result.exitCode;
    }
    if (commandName === '--version' || commandName === '-v') {
        const result = enrichCommandResult(createVersionResult(process.cwd()));
        writeResult(result, io.stdout, outputFormat);
        return result.exitCode;
    }
    if (commandName === 'help') {
        const targetCommand = rootHelpSubcommand(commandArgs);
        if (!targetCommand) {
            const result = enrichCommandResult(createGlobalHelpResult(process.cwd(), rawCommandArgs));
            writeResult(result, io.stdout, outputFormat);
            return result.exitCode;
        }
        const spec = getCommandSpec(targetCommand);
        if (!spec) {
            const result = enrichCommandResult(makeResult({
                ok: false,
                command: 'help',
                cwd: process.cwd(),
                messages: [message('error', 'ATM_CLI_UNKNOWN_COMMAND', `Unknown command: ${targetCommand}`)],
                evidence: {
                    commands: Object.keys(cliCommandRunners)
                }
            }));
            writeResult(result, outputFormat === 'json' ? io.stdout : io.stderr, outputFormat);
            return result.exitCode;
        }
        const result = enrichCommandResult(makeHelpResult(spec, process.cwd()));
        writeResult(result, io.stdout, outputFormat);
        return result.exitCode;
    }
    const commandStartedAt = process.hrtime.bigint();
    const runner = cliCommandRunners[commandName];
    if (!runner) {
        const result = enrichCommandResult(makeResult({
            ok: false,
            command: commandName,
            cwd: process.cwd(),
            messages: [message('error', 'ATM_CLI_UNKNOWN_COMMAND', `Unknown command: ${commandName}`)],
            evidence: {
                commands: Object.keys(cliCommandRunners)
            }
        }));
        recordCommandGateTelemetry(process.cwd(), commandName, commandStartedAt, result, commandArgs);
        writeResult(result, outputFormat === 'json' ? io.stdout : io.stderr, outputFormat);
        return result.exitCode;
    }
    if (commandArgs.includes('--help') || commandArgs.includes('-h')) {
        const spec = getCommandSpec(commandName);
        if (!spec) {
            const result = enrichCommandResult(makeResult({
                ok: false,
                command: commandName,
                cwd: process.cwd(),
                messages: [message('error', 'ATM_CLI_HELP_NOT_FOUND', `No help spec found for ${commandName}.`)],
                evidence: {}
            }));
            writeResult(result, outputFormat === 'json' ? io.stdout : io.stderr, outputFormat);
            return result.exitCode;
        }
        // ATM-GOV-0364: `atm tasks import --help` asks about `import`, not about
        // every flag registered under `tasks`. The first bare token is the
        // subcommand the caller is actually asking about.
        const helpSubcommand = commandArgs.find((arg) => !arg.startsWith('-'));
        const result = enrichCommandResult(makeHelpResult(spec, process.cwd(), helpSubcommand));
        writeResult(result, io.stdout, outputFormat);
        return result.exitCode;
    }
    if (commandName !== 'doctor') {
        const trustIntegrity = checkStartupIntegrity(resolveBundledIntegrityRoot());
        if (!trustIntegrity.ok) {
            const result = enrichCommandResult(makeResult({
                ok: false,
                command: commandName,
                cwd: process.cwd(),
                messages: [message('error', 'ATM_RELEASE_INTEGRITY_FAILED', 'Bundled ATM release integrity check failed; refusing to run non-read-only commands.', { mode: trustIntegrity.mode })],
                evidence: { trustIntegrity }
            }));
            recordCommandGateTelemetry(process.cwd(), commandName, commandStartedAt, result, commandArgs);
            writeResult(result, outputFormat === 'json' ? io.stdout : io.stderr, outputFormat);
            return result.exitCode;
        }
    }
    const knownBadStatus = checkStartupKnownBadVersion();
    if (!knownBadStatus.ok && !isKnownBadReadOnlyCommand(commandName, commandArgs)) {
        const result = enrichCommandResult(makeResult({
            ok: false,
            command: commandName,
            cwd: process.cwd(),
            messages: [message('error', 'ATM_KNOWN_BAD_VERSION_BLOCKED', 'This ATM CLI version is marked known-bad; refusing to run write-oriented commands.', {
                    currentVersion: knownBadStatus.currentVersion,
                    replacementVersion: knownBadStatus.match?.replacementVersion ?? null,
                    reasonSummary: knownBadStatus.match?.reasonSummary ?? null,
                    severity: knownBadStatus.match?.severity ?? null,
                    mode: knownBadStatus.mode
                })],
            evidence: { knownBadStatus }
        }));
        recordCommandGateTelemetry(process.cwd(), commandName, commandStartedAt, result, commandArgs);
        writeResult(result, outputFormat === 'json' ? io.stdout : io.stderr, outputFormat);
        return result.exitCode;
    }
    const claimShareTouch = touchClaimShareForCommand(commandName, commandArgs);
    try {
        const rawResult = await runner(commandArgs);
        const result = enrichCommandResult(attachClaimShareTouch(rawResult, claimShareTouch));
        recordCommandGateTelemetry(process.cwd(), commandName, commandStartedAt, result, commandArgs);
        writeResult(result, outputFormat === 'json' || result.ok ? io.stdout : io.stderr, outputFormat);
        return result.exitCode;
    }
    catch (error) {
        const cliError = error instanceof CliError
            ? error
            : new CliError('ATM_CLI_UNHANDLED', error instanceof Error ? error.message : String(error), {
                details: { stack: error instanceof Error ? error.stack ?? null : null }
            });
        const result = enrichCommandResult(attachClaimShareTouch(makeResult({
            ok: false,
            command: commandName,
            cwd: process.cwd(),
            messages: [message('error', cliError.code, cliError.message, withUnsupportedOptionHints(commandName, commandArgs, cliError.message, cliError.details))],
            evidence: {}
        }), claimShareTouch), { cliErrorExitCode: cliError.exitCode });
        recordCommandGateTelemetry(process.cwd(), commandName, commandStartedAt, result, commandArgs);
        writeResult(result, outputFormat === 'json' ? io.stdout : io.stderr, outputFormat);
        return result.exitCode;
    }
}
function createGlobalHelpResult(cwd, argv = []) {
    const commands = listCommandSpecs()
        .map((spec) => ({ command: spec.name, summary: spec.summary }))
        .sort((left, right) => left.command.localeCompare(right.command));
    return makeResult({
        ok: true,
        command: 'help',
        cwd,
        messages: [message('info', 'ATM_CLI_HELP', 'Use "node atm.mjs <command> --help" for command details.')],
        evidence: {
            commands,
            firstRun: createFirstRunContract(argv, resolveFirstRunRuntime(Object.keys(cliCommandRunners), import.meta.url)),
            outputModes: ['json', 'pretty']
        }
    });
}
function createVersionResult(cwd) {
    const version = readFrameworkVersion();
    const runnerMode = describeRunnerMode(cwd);
    const runnerSourceDrift = inspectRunnerSourceDrift(cwd);
    return makeResult({
        ok: true,
        command: 'version',
        cwd,
        messages: [
            message('info', 'ATM_CLI_VERSION', `ATM framework version ${version}.`),
            ...(runnerSourceDrift.syncRequired
                ? [message('warning', 'ATM_RUNNER_SOURCE_DRIFT', runnerSourceDrift.advisory, runnerSourceDrift)]
                : [])
        ],
        evidence: {
            frameworkVersion: version,
            runtimeBuildIdentity: readRuntimeBuildIdentity(import.meta.url),
            runnerMode,
            runnerSourceDrift
        }
    });
}
function stripFormatFlags(argv) {
    return argv.filter((arg) => arg !== '--json' && arg !== '--pretty');
}
function selectOutputFormat(argv, io) {
    if (argv.includes('--json')) {
        return 'json';
    }
    if (argv.includes('--pretty')) {
        return 'pretty';
    }
    return io.stdout?.isTTY ? 'pretty' : 'json';
}
const isDirectRun = process.argv[1]
    ? path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
    : false;
if (isDirectRun) {
    process.exitCode = await runCli();
}
