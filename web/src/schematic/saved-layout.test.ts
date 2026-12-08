import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readLayout, withoutLayout, writeLayout } from './saved-layout.ts';

const SOURCE = 'chip Main(a) -> out:\n    out = not a\n';

test('positions survive a write and read', () => {
  const positions = new Map([['in:a', { x: 40.4, y: 80 }], ['op:gate:out#0', { x: 200, y: 75.6 }]]);
  const written = writeLayout(SOURCE, 'Main', positions);
  assert.deepEqual(readLayout(written, 'Main'), new Map([['in:a', { x: 40, y: 80 }], ['op:gate:out#0', { x: 200, y: 76 }]]));
  assert.equal(withoutLayout(written), SOURCE.trimEnd());
});

test('each chip keeps its own line and rewriting replaces it', () => {
  const first = writeLayout(SOURCE, 'Main', new Map([['in:a', { x: 1, y: 2 }]]));
  const second = writeLayout(first, 'Other', new Map([['in:b', { x: 3, y: 4 }]]));
  const third = writeLayout(second, 'Main', new Map([['in:a', { x: 5, y: 6 }]]));
  assert.equal(third.split('\n').filter((line) => line.startsWith('#@layout')).length, 2);
  assert.deepEqual(readLayout(third, 'Main'), new Map([['in:a', { x: 5, y: 6 }]]));
  assert.deepEqual(readLayout(third, 'Other'), new Map([['in:b', { x: 3, y: 4 }]]));
});

test('clearing removes the line and broken lines are ignored', () => {
  const written = writeLayout(SOURCE, 'Main', new Map([['in:a', { x: 1, y: 2 }]]));
  assert.equal(readLayout(writeLayout(written, 'Main', null), 'Main'), null);
  assert.equal(readLayout(`${SOURCE}#@layout Main {broken\n`, 'Main'), null);
});
