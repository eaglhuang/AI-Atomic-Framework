// Sharding must be deterministic, disjoint, and cover the full set; serial tests
// stay together in shard 1 and quarantine is filtered before sharding.
import assert from 'node:assert/strict';
import { parseShardSpec, selectShard, type ShardSpec } from '../../scripts/run-cli-test-sweep.ts';

const names = Array.from({ length: 23 }, (_, i) => `t${String(i).padStart(2, '0')}.test.ts`);
const serial = new Set(['t03.test.ts', 't17.test.ts']);

for (const total of [1, 2, 3, 4, 7, 30]) {
  const seen: string[] = [];
  for (let index = 1; index <= total; index += 1) {
    const shard = { index, total } as ShardSpec;
    const a = selectShard(names, serial, shard);
    assert.deepEqual(a, selectShard([...names].reverse(), serial, shard), 'input order does not change the result');
    seen.push(...a.parallel, ...a.serial);
    if (index !== 1) assert.deepEqual(a.serial, [], 'serial tests only run in shard 1');
  }
  assert.equal(new Set(seen).size, seen.length, `n=${total}: shards are disjoint`);
  assert.deepEqual([...seen].sort(), [...names].sort(), `n=${total}: union equals the full set`);
}

const one = selectShard(names, serial, { index: 1, total: 1 });
assert.deepEqual([...one.parallel, ...one.serial].sort(), [...names].sort(), '1/1 is the unsharded run');
assert.deepEqual(selectShard(names, serial, { index: 1, total: 4 }).serial, ['t03.test.ts', 't17.test.ts']);

// Balance: parallel shard sizes differ by at most one.
const sizes = [1, 2, 3, 4].map((index) => selectShard(names, new Set(), { index, total: 4 }).parallel.length);
assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1);

// Quarantine is applied before sharding, so a quarantined name never appears in any shard.
const quarantined = new Set(['t05.test.ts']);
const live = names.filter((name) => !quarantined.has(name));
const union = [1, 2, 3].flatMap((index) => { const a = selectShard(live, serial, { index, total: 3 }); return [...a.parallel, ...a.serial]; });
assert.equal(union.includes('t05.test.ts'), false);
assert.equal(union.length, live.length);

assert.deepEqual(parseShardSpec('2/4'), { index: 2, total: 4 });
for (const bad of ['', '0/4', '5/4', '1/0', 'a/b', '1', '1/2/3', '-1/2', '1.5/2']) assert.equal(typeof parseShardSpec(bad), 'string', `rejects "${bad}"`);
console.log('cli-test-sweep-shard: ok');
