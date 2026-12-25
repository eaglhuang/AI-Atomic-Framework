import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

import { readSessionTranscript } from '../../packages/cli/src/commands/tasks/audit-changed-scope.ts';

// The changed-only audit streams the transcript in chunks and bounds its stdin wait.
// Chunk sizes of 1..7 bytes split multi-byte characters and lines at every offset.
const dir = mkdtempSync(path.join(os.tmpdir(), 'atm-tasks-audit-stream-'));
const modulePath = path.resolve('packages/cli/src/commands/tasks/audit-changed-scope.ts');

const lines = [
  '{"type":"user","timestamp":"2026-06-02T10:00:00.000Z","message":{"content":"中文 🤖 emoji"}}',
  '',
  '{"type":"assistant","timestamp":"2026-06-01T09:00:00.000Z","message":{"content":[{"type":"tool_use","name":"Edit","input":{"file_path":"C:/repo/a.md"}}]}}',
  '{ not json at all 漢字',
  '{"type":"assistant","timestamp":"2026-06-03T11:00:00.000Z","message":{"content":[{"type":"tool_use","name":"Write","input":{"file_path":"C:/repo/中文/b.json"}},{"type":"tool_use","name":"Bash","input":{"command":"x"}},{"type":"tool_use","name":"NotebookEdit","input":{"notebook_path":"C:/repo/c.ipynb"}}]}}\r',
  'null',
  '{"type":"user","timestamp":"2026-06-04T12:00:00.000Z"}'
];
// No trailing newline on the last record: the final open line must still be parsed.
const transcript = path.join(dir, 'session.jsonl');
writeFileSync(transcript, lines.join('\n'), 'utf8');

// Reference: the whole-file parse this module used before streaming.
function wholeFileReference(text: string) {
  let startedAt = Number.POSITIVE_INFINITY;
  const editedFiles: string[] = [];
  const editToolNames = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
  for (const line of text.split('\n')) {
    let record: any;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    const at = typeof record?.timestamp === 'string' ? Date.parse(record.timestamp) : Number.NaN;
    if (at < startedAt) startedAt = at;
    const content = record?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type !== 'tool_use' || !editToolNames.has(block.name)) continue;
      const file = block.input?.file_path ?? block.input?.notebook_path;
      if (typeof file === 'string') editedFiles.push(file);
    }
  }
  // Duplicates are dropped: the audit only uses the paths as a set.
  return Number.isFinite(startedAt) ? { startedAt: new Date(startedAt).toISOString(), editedFiles: [...new Set(editedFiles)] } : null;
}

const expected = wholeFileReference(readFileSync(transcript, 'utf8'));
assert.ok(expected, 'the reference parse finds a timestamp');
assert.equal(expected.startedAt, '2026-06-01T09:00:00.000Z');

for (const chunkBytes of [1, 2, 3, 4, 5, 6, 7, 16, 64, 1 << 23]) {
  // The cache is off here, so every chunk size reads the file from byte 0.
  const read = readSessionTranscript(transcript, chunkBytes, null);
  assert.equal(read.ok, true, `chunk ${chunkBytes}: streamed read succeeds`);
  assert.deepEqual(read.session, expected, `chunk ${chunkBytes}: same result as a whole-file parse`);
}

// The scan cache resumes at the last complete line. Appends are read incrementally, while a
// rewritten or truncated file, or one with a changed head or tail, is read again from byte 0.
const cacheDir = path.join(dir, "cache");
const grow = path.join(dir, "grow.jsonl");
const sameAsWhole = (text: string, label: string) => {
  writeFileSync(grow, text, "utf8");
  const read = readSessionTranscript(grow, 5, cacheDir);
  assert.equal(read.ok, true, label);
  assert.deepEqual(read.session, wholeFileReference(text), label);
};
const head = lines.slice(0, 3).join("\n") + "\n";
sameAsWhole(head, "cache: first read");
sameAsWhole(head + lines.slice(3).join("\n"), "cache: appended, unterminated last line");
sameAsWhole(head + lines.join("\n") + "\n", "cache: appended, newline added");
sameAsWhole(lines.slice(0, 2).join("\n") + "\n", "cache: truncated below the cached offset");
sameAsWhole(lines.slice(0, 3).join("\n").replace("2026-06-01", "2026-05-01") + "\n" + lines.slice(3).join("\n") + "\n", "cache: rewritten head");
sameAsWhole(lines.slice(0, 3).join("\n") + "\n" + lines.slice(3).join("\n").replace("2026-06-04", "2026-06-05") + "\n", "cache: rewritten tail");
writeFileSync(path.join(cacheDir, "broken.json"), "{ not json", "utf8");
sameAsWhole(head, "cache: unreadable cache file falls back");

// A file with no timestamp is not a session, whatever its size.
const noStamp = path.join(dir, 'no-stamp.jsonl');
writeFileSync(noStamp, '{"type":"user"}\nnot json\n', 'utf8');
const noStampRead = readSessionTranscript(noStamp, 3);
assert.equal(noStampRead.ok, false);
assert.match(noStampRead.reason, /carries no timestamp/);

// A missing or unreadable file reports why, instead of throwing.
const missing = readSessionTranscript(path.join(dir, 'missing.jsonl'), 3);
assert.equal(missing.ok, false);
assert.match(missing.reason, /unreadable: .*missing\.jsonl \(ENOENT/);

// Probe that runs the real resolver in a child process, so stdin is controlled exactly.
const probe = path.join(dir, 'probe.ts');
writeFileSync(probe, [
  `const { resolveChangedAuditScope } = await import(${JSON.stringify(pathToFileURL(modulePath).href)});`,
  'const scope = await resolveChangedAuditScope(process.argv[2], null, { stdinTimeoutMs: Number(process.argv[3]) });',
  'console.log(JSON.stringify(scope));'
].join('\n'), 'utf8');

function runProbe(stdinPayload: string | null, timeoutMs: number, leaveOpen: boolean): Promise<{ code: number | null; out: any }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--strip-types', probe, dir, String(timeoutMs)], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { out += chunk; });
    const guard = setTimeout(() => { child.kill(); reject(new Error('probe did not exit')); }, 30000);
    child.on('close', (code) => {
      clearTimeout(guard);
      try {
        const line = out.trim().split('\n').at(-1) ?? '';
        resolve({ code, out: JSON.parse(line) });
      } catch {
        reject(new Error(`probe output was not JSON: ${out}`));
      }
    });
    if (stdinPayload !== null) child.stdin.write(stdinPayload);
    if (!leaveOpen) child.stdin.end();
  });
}

// A stdin pipe that never closes must not hang: the audit falls back with a reason.
const hung = await runProbe(null, 300, true);
assert.equal(hung.code, 0, 'the probe exits even though stdin stays open');
assert.equal(hung.out.kind, 'full');
assert.match(hung.out.reason, /stdin could not be read: stdin did not close within 300 ms/);

// A closed stdin carrying a transcript path is read as before.
const closed = await runProbe(JSON.stringify({ transcript_path: transcript }), 300, false);
assert.equal(closed.code, 0);
assert.equal(closed.out.kind, 'full');
assert.doesNotMatch(closed.out.reason, /stdin|no session transcript/, 'the payload was read, so only git (not a temp dir) fails');

// A closed stdin with no payload falls back as before.
const empty = await runProbe('', 300, false);
assert.match(empty.out.reason, /no session transcript was provided/);

rmSync(dir, { recursive: true, force: true });
console.log('tasks audit transcript stream and stdin bound: ok');
