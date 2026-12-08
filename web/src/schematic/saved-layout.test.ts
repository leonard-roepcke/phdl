import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractLegacyLayout, readLayout, writeLayout } from './saved-layout.ts';

test('positions survive a write and read', () => {
  const positions = new Map([['in:a', { x: 40.4, y: 80 }], ['op:gate:out#0', { x: 200, y: 75.6 }]]);
  const written = writeLayout('', 'Main', positions);
  assert.deepEqual(readLayout(written, 'Main'), new Map([['in:a', { x: 40, y: 80 }], ['op:gate:out#0', { x: 200, y: 76 }]]));
});

test('each chip keeps its own entry and rewriting replaces it', () => {
  const first = writeLayout('', 'Main', new Map([['in:a', { x: 1, y: 2 }]]));
  const second = writeLayout(first, 'Other', new Map([['in:b', { x: 3, y: 4 }]]));
  const third = writeLayout(second, 'Main', new Map([['in:a', { x: 5, y: 6 }]]));
  assert.deepEqual(readLayout(third, 'Main'), new Map([['in:a', { x: 5, y: 6 }]]));
  assert.deepEqual(readLayout(third, 'Other'), new Map([['in:b', { x: 3, y: 4 }]]));
});

test('clearing removes the chip and broken files are ignored', () => {
  const written = writeLayout('', 'Main', new Map([['in:a', { x: 1, y: 2 }]]));
  assert.equal(readLayout(writeLayout(written, 'Main', null), 'Main'), null);
  assert.equal(writeLayout(written, 'Main', null), '');
  assert.equal(readLayout('{broken', 'Main'), null);
});

test('legacy #@layout lines move out of the source', () => {
  const source = 'chip Main(a) -> out:\n    out = not a\n\n#@layout Main {"in:a":[1,2]}\n#@layout Bad {broken\n';
  const extracted = extractLegacyLayout(source);
  assert.equal(extracted.source, 'chip Main(a) -> out:\n    out = not a\n');
  assert.deepEqual(readLayout(extracted.layout, 'Main'), new Map([['in:a', { x: 1, y: 2 }]]));
  assert.deepEqual(extractLegacyLayout('chip A() -> b:\n'), { source: 'chip A() -> b:\n', layout: '' });
});
