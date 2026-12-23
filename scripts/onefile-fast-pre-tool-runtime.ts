import { classifyFastPathPreTool } from '../packages/cli/src/commands/integration-hooks/pre-tool-fast-path.ts';

/**
 * Runtime fragment injected into the sealed onefile launcher: answer pre-tool
 * calls that cannot change anything before the payload is extracted or the CLI
 * is loaded. Every other call gets the stdin already read and takes the full path.
 */
export function renderOnefileFastPreToolRuntime(): string {
  return `${classifyFastPathPreTool.toString()}
` + String.raw`async function tryFastPreTool(args) {
  if (args[0] !== 'integration' || args[1] !== 'hook' || args[2] !== 'pre-tool') return false;
  let editor = 'unknown';
  for (let index = 3; index < args.length; index += 1) {
    if (args[index] === '--json') continue;
    if (args[index] === '--editor' && args[index + 1] && !args[index + 1].startsWith('--')) { editor = args[++index]; continue; }
    return false;
  }
  const noStdin = process.env.ATM_HOOK_NO_STDIN;
  if (noStdin === '1' || noStdin === 'true' || process.stdin.isTTY) return false;
  const startedAt = process.hrtime.bigint();
  const text = await readPreToolStdin();
  globalThis.__atmHookStdinText = text;
  let payload = null;
  try { payload = JSON.parse(text.trim()); } catch { return false; }
  const fastPath = classifyFastPathPreTool(payload);
  if (!fastPath) return false;
  const toolName = payload.tool_name ?? payload.toolName;
  const passText = fastPath === 'read-only-tool' ? 'ATM pre-tool hook passed (read-only tool).' : 'ATM pre-tool hook passed (look-only command).';
  recordFastPreToolTelemetry(startedAt, payload);
  process.stdout.write(JSON.stringify({
    ok: true,
    command: 'integration',
    mode: 'standalone',
    cwd: process.cwd(),
    messages: [{ level: 'info', code: 'ATM_INTEGRATION_PRE_TOOL_OK', text: passText, data: { editor, toolName, fastPath } }],
    evidence: { action: 'hook pre-tool', editor, toolName, fastPath, launcher: true },
    severity: 'success',
    exitCode: 0,
    blocking: false,
    diagnostics: { errorCodes: [], warningCodes: [], infoCodes: ['ATM_INTEGRATION_PRE_TOOL_OK'] }
  }) + '\n');
  return true;
}

function readPreToolStdin() {
  const configured = Number(process.env.ATM_HOOK_STDIN_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(configured) && configured > 0 ? configured : 2000;
  return new Promise((resolve) => {
    const stdin = process.stdin;
    const chunks = [];
    let settled = false;
    const onData = (chunk) => { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); };
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stdin.off('data', onData);
      stdin.off('end', finish);
      stdin.off('error', finish);
      try { stdin.pause(); stdin.destroy(); } catch {}
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    const timer = setTimeout(finish, timeoutMs);
    stdin.on('data', onData);
    stdin.once('end', finish);
    stdin.once('error', finish);
    stdin.resume();
  });
}

function recordFastPreToolTelemetry(startedAt, payload) {
  // Diagnostics only: a failed write never changes the verdict.
  try {
    if (!existsSync(path.join(process.cwd(), '.atm'))) return;
    const runId = 'run-' + process.pid;
    const directory = path.join(process.cwd(), '.atm', 'runtime', 'telemetry', 'gate-events', runId);
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, 'process-' + process.pid + '.jsonl'), JSON.stringify({
      specVersion: 'atm.gateTelemetry.v1',
      eventId: 'gte-' + process.pid + '-' + Date.now(),
      sequence: Date.now(),
      observedAt: new Date().toISOString(),
      gate: 'integration',
      checkId: 'command.integration.execution',
      checkVersion: '1.0.0',
      policyVersion: '1.0.0',
      eligible: true,
      result: 'pass',
      reasonClass: 'pass',
      errorCode: null,
      durationMs: Number(process.hrtime.bigint() - startedAt) / 1000000,
      actorId: process.env.ATM_ACTOR_ID || 'unknown',
      runId,
      correlationId: 'corr-' + process.pid + '-' + Date.now(),
      sessionId: typeof payload.session_id === 'string' ? payload.session_id : null,
      agentId: typeof payload.agent_id === 'string' ? payload.agent_id : null,
      command: 'integration',
      runnerVersion: frameworkVersion,
      source: 'runtime'
    }) + '\n', { encoding: 'utf8', flag: 'a' });
  } catch {}
}`;
}
