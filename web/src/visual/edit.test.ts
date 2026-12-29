import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addBlock, type EditResult } from './edit.ts';

const MAIN = 'chip Main(a, b) -> out:\n    out = a ^ b\n';

const errorOf = (result: EditResult): string => (result.ok ? '' : result.error);

test('a new block is defined and placed in the current chip', () => {
  const result = addBlock(MAIN, 'Main', ' alu ');
  assert.deepEqual(result, {
    ok: true,
    source: 'chip Main(a, b) -> out:\n    out = a ^ b\n    alu1 = Alu(_)\n\nchip Alu(in1) -> out1:\n    out1 = _\n',
  });
});

test('taken and invalid block names are refused', () => {
  assert.match(errorOf(addBlock(MAIN, 'Main', 'main')), /already exists/);
  for (const name of ['', '1bit', 'half adder', 'a-b']) assert.match(errorOf(addBlock(MAIN, 'Main', name)), /starts with a letter/);
});
