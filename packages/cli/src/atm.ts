#!/usr/bin/env node
import { readRuntimeBuildIdentity } from './commands/shared/runtime-build-identity.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordCommandGateTelemetry } from './commands/setup/telemetry.ts';
export { recordCommandGateTelemetry } from './telemetry/command-gate.ts';
import { getCommandSpec, listCommandSpecs } from './commands/command-specs.ts';
import { createFirstRunContract, resolveFirstRunRuntime, rootHelpSubcommand } from './commands/first-run.ts';
import { applyLaneSessionFlagFromArgv } from './commands/shared/lane-session-flag.ts';
import { withUnsupportedOptionHints } from './commands/shared/usage-error-hints.ts';
import { attachClaimShareTouch, touchClaimShareForCommand } from './commands/shared/claim-share-touch.ts';
import { applyOutputProjectionFlagsFromArgv, CliError, enrichCommandResult, makeHelpResult, makeResult, message, readFrameworkVersion, writeResult, type CommandResult } from './commands/shared.ts';
import { checkStartupKnownBadVersion, isKnownBadReadOnlyCommand } from './startup-known-bad.ts';
import { checkStartupIntegrity, resolveBundledIntegrityRoot } from './startup-integrity.ts';
import { runIdentity } from './commands/identity.ts';
import { runBroker } from './commands/broker.ts';
import { runRoute } from './commands/route.ts';
import { inspectRunnerSourceDrift } from './commands/framework-development/closure-packet-schema.ts';
import { describeRunnerMode } from './commands/next/runner-mode.ts';

import { runAtomize } from './commands/atomize.ts';
import { runATMChart } from './commands/atm-chart.ts';
import { runBaseline } from './commands/baseline.ts';
import { runBatch } from './commands/batch.ts';
import { runBootstrap } from './commands/bootstrap-entry.ts';
import { runSetup } from './commands/setup.ts';
import { runBudget } from './commands/budget.ts';
import { runCandidates } from './commands/candidates.ts';
import { runCreate } from './commands/create.ts';
import { runCreateMap } from './commands/create-map.ts';
import { runDoctor } from './commands/doctor.ts';
import { runEmergency } from './commands/emergency.ts';
import { runExplain } from './commands/explain.ts';
import { runExperience } from './commands/experience.ts';
import { runEvidence } from './commands/evidence.ts';
import { runFrameworkMode } from './commands/framework-development.ts';
import { runAtmGit } from './commands/git-governance.ts';
import { runGuard } from './commands/guard.ts';
import { runGitHooks, runHook } from './commands/hook.ts';
import { runGuide } from './commands/guide.ts';
import { runHandoff } from './commands/handoff.ts';
import { runInit } from './commands/init.ts';
import { runInternalRelease } from './commands/internal-release.ts';
import { runCharter } from './commands/charter.ts';
import { runIntegration } from './commands/integration.ts';
import { runLane } from './commands/lane.ts';
import { runLock } from './commands/lock.ts';
import { runNext } from './commands/next.ts';
import { runOrient } from './commands/orient.ts';
import { runPlan } from './commands/plan.ts';
import { runPolice } from './commands/police.ts';
import { runQuickfix } from './commands/quickfix.ts';
import { runResidue } from './commands/residue.ts';
import { runSelfHostAlphaAsync } from './commands/self-host-alpha.ts';
import { runSpec } from './commands/spec.ts';
import { runStart } from './commands/start.ts';
import { runStatus } from './commands/status.ts';
import { runTasks } from './commands/tasks.ts';
import { runUpgrade } from './commands/upgrade.ts';
import { runTelemetry } from './commands/telemetry.ts';
import { runTeam } from './commands/team.ts';
import { runTestAsync } from './commands/test.ts';
import { runValidate } from './commands/validate.ts';
import { runVerify } from './commands/verify.ts';
import { runWelcome } from './commands/welcome.ts';
import { runRegistry } from './commands/registry.ts';
import { runRegistryDiff } from './commands/registry-diff.ts';
import { runReplacementLane } from './commands/replacement-lane.ts';
import { runRollback } from './commands/rollback.ts';
import { runReview } from './commands/review.ts';
import { runReviewAdvisory } from './commands/review-advisory.ts';
import { runMigrate } from './commands/migrate.ts';
import { runAgentPack } from './commands/agent-pack.ts';
import { runActor } from './commands/actor.ts';
import { runAtomRef } from './commands/atom-ref.ts';
import { runAtomCapsule } from './commands/atom-capsule.ts';
import { runMapCapsule } from './commands/map-capsule.ts';
import { runRescue } from './commands/rescue.ts';
import { runDaemon } from './commands/daemon.ts';
import { runCache } from './commands/cache.ts';
import { runCleanup } from './commands/cleanup/index.ts';
import { runResourceLock } from './commands/resource-lock/index.ts';
import { runHealthReport } from './commands/health-report.ts';
import { runTaskflow } from './commands/taskflow.ts';
import { runTaskView } from './commands/task-view.ts';
import { runWriteTicket } from './commands/write-ticket.ts';
import { applyProjectRootRedirect } from './commands/shared/project-root.ts';

type CliRunner = (argv: string[]) => Promise<CommandResult | object> | CommandResult | object;
export const cliCommandRunners: Record<string, CliRunner> = {
  atomize: runAtomize,
  'atm-chart': runATMChart,
  baseline: runBaseline,
  batch: runBatch,
  bootstrap: runBootstrap,
  setup: runSetup,
  budget: runBudget,
  candidates: runCandidates,
  create: runCreate,
  'create-map': runCreateMap,
  doctor: runDoctor,
  emergency: runEmergency,
  explain: runExplain,
  experience: runExperience,
  evidence: runEvidence,
  'framework-mode': runFrameworkMode,
  git: runAtmGit,
  guard: runGuard,
  hook: runHook,
  guide: runGuide,
  handoff: runHandoff,
  init: runInit,
  'internal-release': runInternalRelease,
  charter: runCharter,
  'git-hooks': runGitHooks,
  integration: runIntegration,
  lane: runLane,
  lock: runLock,
  next: runNext,
  orient: runOrient,
  plan: runPlan,
  police: runPolice,
  quickfix: runQuickfix,
  residue: runResidue,
  'self-host-alpha': runSelfHostAlphaAsync,
  spec: runSpec,
  start: runStart,
  status: runStatus,
  tasks: runTasks,
  upgrade: runUpgrade,
  telemetry: runTelemetry,
  team: runTeam,
  test: runTestAsync,
  validate: runValidate,
  verify: runVerify,
  welcome: runWelcome,
  registry: runRegistry,
  'registry-diff': runRegistryDiff,
  'replacement-lane': runReplacementLane,
  rollback: runRollback,
  review: runReview,
  'review-advisory': runReviewAdvisory,
  migrate: runMigrate,
  'agent-pack': runAgentPack,
  actor: runActor,
  'atom-ref': runAtomRef,
  'atom-capsule': runAtomCapsule,
  'map-capsule': runMapCapsule,
  rescue: runRescue,
  daemon: runDaemon,
  cache: runCache,
  cleanup: runCleanup,
  'resource-lock': runResourceLock,
  'health-report': runHealthReport,
  identity: runIdentity,
  taskflow: runTaskflow,
  'task-view': runTaskView,
  broker: runBroker,
  route: runRoute,
  'write-ticket': runWriteTicket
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
    const result = enrichCommandResult(attachClaimShareTouch(rawResult as CommandResult, claimShareTouch));
    recordCommandGateTelemetry(process.cwd(), commandName, commandStartedAt, result, commandArgs);
    writeResult(result, outputFormat === 'json' || result.ok ? io.stdout : io.stderr, outputFormat);
    return result.exitCode;
  } catch (error) {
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


function createGlobalHelpResult(cwd: string, argv: readonly string[] = []) {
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

function createVersionResult(cwd: string) {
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

function stripFormatFlags(argv: string[]) {
  return argv.filter((arg) => arg !== '--json' && arg !== '--pretty');
}

function selectOutputFormat(argv: string[], io: { stdout?: { isTTY?: boolean } | null; stderr?: unknown }) {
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
