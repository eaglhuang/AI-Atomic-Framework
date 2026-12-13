import assert from 'node:assert/strict';
import taskflowSpec from '../../command-specs/taskflow.spec.ts';
import { parseArgsForCommand } from '../../shared/command-spec-output.ts';

// Data table: taskflow flags that accumulate across repeated occurrences. Any flag
// listed here must be declared `repeatable` in the spec so the shared parser
// accumulates it instead of keeping only the last value.
const REPEATABLE_TASKFLOW_FLAGS = ['--scope-path', '--validator', '--historical-delivery'] as const;

for (const flag of REPEATABLE_TASKFLOW_FLAGS) {
  const option = (taskflowSpec.options ?? []).find((entry) => entry.flag === flag);
  assert.ok(option, `${flag} must exist in the taskflow spec`);
  assert.equal(option.repeatable, true, `${flag} must be declared repeatable`);
}

const parsed = parseArgsForCommand(taskflowSpec, ['open', '--scope-path', 'a.ts', '--scope-path', 'b.ts', '--validator', 'x', '--validator', 'y,z']);
assert.deepEqual(parsed.options.scopePath, ['a.ts', 'b.ts']);
assert.deepEqual(parsed.options.validator, ['x', 'y,z']);

// A single occurrence keeps working and stays comma-separated-compatible.
const single = parseArgsForCommand(taskflowSpec, ['open', '--scope-path', 'a.ts,b.ts']);
assert.deepEqual(single.options.scopePath, ['a.ts,b.ts']);

console.log('repeatable-flags.spec: ok');

// Legacy hand-written parser: repeated --files accumulates for next/quickfix.
import { parseOptions } from '../../shared/option-and-file-tools.ts';
for (const command of ['next', 'quickfix']) {
  const legacy = parseOptions(['--files', 'a.ts,b.ts', '--files', 'c.ts'], command);
  assert.deepEqual(legacy.options.files, ['a.ts', 'b.ts', 'c.ts'], `${command} --files must accumulate`);
}
console.log('repeatable-flags.spec: legacy --files ok');
