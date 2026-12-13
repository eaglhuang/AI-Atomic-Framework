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
import { inspectRunnerSourceDrift } from './commands/framework-development/closure-packet-schema.ts';
import { describeRunnerMode } from './commands/next/runner-mode.ts';

import { applyProjectRootRedirect } from './commands/shared/project-root.ts';

type CliRunner = (argv: string[]) => Promise<CommandResult | object> | CommandResult | object;

// Command modules load on first use so a hook or other short command does not
// pay module-load cost for the whole command surface.
function lazyRunner<Module extends object>(load: () => Promise<Module>, exportName: keyof Module & string): CliRunner {
  return async (argv: string[]) => ((await load())[exportName] as unknown as CliRunner)(argv);
}
export const cliCommandRunners: Record<string, CliRunner> = {
  atomize: lazyRunner(() => import('./commands/atomize.ts'), 'runAtomize'),
  'atm-chart': lazyRunner(() => import('./commands/atm-chart.ts'), 'runATMChart'),
  baseline: lazyRunner(() => import('./commands/baseline.ts'), 'runBaseline'),
  batch: lazyRunner(() => import('./commands/batch.ts'), 'runBatch'),
  bootstrap: lazyRunner(() => import('./commands/bootstrap-entry.ts'), 'runBootstrap'),
  setup: lazyRunner(() => import('./commands/setup.ts'), 'runSetup'),
  budget: lazyRunner(() => import('./commands/budget.ts'), 'runBudget'),
  candidates: lazyRunner(() => import('./commands/candidates.ts'), 'runCandidates'),
  create: lazyRunner(() => import('./commands/create.ts'), 'runCreate'),
  'create-map': lazyRunner(() => import('./commands/create-map.ts'), 'runCreateMap'),
  doctor: lazyRunner(() => import('./commands/doctor.ts'), 'runDoctor'),
  emergency: lazyRunner(() => import('./commands/emergency.ts'), 'runEmergency'),
  explain: lazyRunner(() => import('./commands/explain.ts'), 'runExplain'),
  experience: lazyRunner(() => import('./commands/experience.ts'), 'runExperience'),
  evidence: lazyRunner(() => import('./commands/evidence.ts'), 'runEvidence'),
  'framework-mode': lazyRunner(() => import('./commands/framework-development.ts'), 'runFrameworkMode'),
  git: lazyRunner(() => import('./commands/git-governance.ts'), 'runAtmGit'),
  guard: lazyRunner(() => import('./commands/guard.ts'), 'runGuard'),
  hook: lazyRunner(() => import('./commands/hook.ts'), 'runHook'),
  guide: lazyRunner(() => import('./commands/guide.ts'), 'runGuide'),
  handoff: lazyRunner(() => import('./commands/handoff.ts'), 'runHandoff'),
  init: lazyRunner(() => import('./commands/init.ts'), 'runInit'),
  'internal-release': lazyRunner(() => import('./commands/internal-release.ts'), 'runInternalRelease'),
  charter: lazyRunner(() => import('./commands/charter.ts'), 'runCharter'),
  'git-hooks': lazyRunner(() => import('./commands/hook.ts'), 'runGitHooks'),
  integration: lazyRunner(() => import('./commands/integration.ts'), 'runIntegration'),
  lane: lazyRunner(() => import('./commands/lane.ts'), 'runLane'),
  lock: lazyRunner(() => import('./commands/lock.ts'), 'runLock'),
  next: lazyRunner(() => import('./commands/next.ts'), 'runNext'),
  orient: lazyRunner(() => import('./commands/orient.ts'), 'runOrient'),
  plan: lazyRunner(() => import('./commands/plan.ts'), 'runPlan'),
  police: lazyRunner(() => import('./commands/police.ts'), 'runPolice'),
  quickfix: lazyRunner(() => import('./commands/quickfix.ts'), 'runQuickfix'),
  residue: lazyRunner(() => import('./commands/residue.ts'), 'runResidue'),
  'self-host-alpha': lazyRunner(() => import('./commands/self-host-alpha.ts'), 'runSelfHostAlphaAsync'),
  spec: lazyRunner(() => import('./commands/spec.ts'), 'runSpec'),
  start: lazyRunner(() => import('./commands/start.ts'), 'runStart'),
  status: lazyRunner(() => import('./commands/status.ts'), 'runStatus'),
  tasks: lazyRunner(() => import('./commands/tasks.ts'), 'runTasks'),
  upgrade: lazyRunner(() => import('./commands/upgrade.ts'), 'runUpgrade'),
  telemetry: lazyRunner(() => import('./commands/telemetry.ts'), 'runTelemetry'),
  team: lazyRunner(() => import('./commands/team.ts'), 'runTeam'),
  test: lazyRunner(() => import('./commands/test.ts'), 'runTestAsync'),
  validate: lazyRunner(() => import('./commands/validate.ts'), 'runValidate'),
  verify: lazyRunner(() => import('./commands/verify.ts'), 'runVerify'),
  welcome: lazyRunner(() => import('./commands/welcome.ts'), 'runWelcome'),
  registry: lazyRunner(() => import('./commands/registry.ts'), 'runRegistry'),
  'registry-diff': lazyRunner(() => import('./commands/registry-diff.ts'), 'runRegistryDiff'),
  'replacement-lane': lazyRunner(() => import('./commands/replacement-lane.ts'), 'runReplacementLane'),
  rollback: lazyRunner(() => import('./commands/rollback.ts'), 'runRollback'),
  review: lazyRunner(() => import('./commands/review.ts'), 'runReview'),
  'review-advisory': lazyRunner(() => import('./commands/review-advisory.ts'), 'runReviewAdvisory'),
  migrate: lazyRunner(() => import('./commands/migrate.ts'), 'runMigrate'),
  'agent-pack': lazyRunner(() => import('./commands/agent-pack.ts'), 'runAgentPack'),
  actor: lazyRunner(() => import('./commands/actor.ts'), 'runActor'),
  'atom-ref': lazyRunner(() => import('./commands/atom-ref.ts'), 'runAtomRef'),
  'atom-capsule': lazyRunner(() => import('./commands/atom-capsule.ts'), 'runAtomCapsule'),
  'map-capsule': lazyRunner(() => import('./commands/map-capsule.ts'), 'runMapCapsule'),
  rescue: lazyRunner(() => import('./commands/rescue.ts'), 'runRescue'),
  daemon: lazyRunner(() => import('./commands/daemon.ts'), 'runDaemon'),
  cache: lazyRunner(() => import('./commands/cache.ts'), 'runCache'),
  cleanup: lazyRunner(() => import('./commands/cleanup/index.ts'), 'runCleanup'),
  'resource-lock': lazyRunner(() => import('./commands/resource-lock/index.ts'), 'runResourceLock'),
  'health-report': lazyRunner(() => import('./commands/health-report.ts'), 'runHealthReport'),
  identity: lazyRunner(() => import('./commands/identity.ts'), 'runIdentity'),
  taskflow: lazyRunner(() => import('./commands/taskflow.ts'), 'runTaskflow'),
  'task-view': lazyRunner(() => import('./commands/task-view.ts'), 'runTaskView'),
  broker: lazyRunner(() => import('./commands/broker.ts'), 'runBroker'),
  route: lazyRunner(() => import('./commands/route.ts'), 'runRoute'),
  'write-ticket': lazyRunner(() => import('./commands/write-ticket.ts'), 'runWriteTicket')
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
