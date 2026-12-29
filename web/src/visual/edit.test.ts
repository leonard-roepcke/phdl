import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addBlock, addChip, addInput, addOutput, setPortWidth, type EditResult } from './edit.ts';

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

test('a new chip can be created without placing it, even in an empty file', () => {
  const chip = 'chip Alu(in1) -> out1:\n    out1 = _\n';
  assert.deepEqual(addChip(MAIN, 'alu'), { ok: true, source: `${MAIN}\n${chip}` });
  assert.deepEqual(addChip('', 'alu'), { ok: true, source: chip });
});

test('ports are added with a width and can be resized', () => {
  const wideInput = addInput(MAIN, 'Main', 8);
  assert.ok(wideInput.ok && wideInput.source.startsWith('chip Main(a, b, in1[8]) -> out:'));
  const wideOutput = addOutput(MAIN, 'Main', 4);
  assert.ok(wideOutput.ok && wideOutput.source.startsWith('chip Main(a, b) -> (out, out1[4]):'));
  const resized = setPortWidth('chip Main(a[8], b) -> out:\n    out = b\n', 'Main', { kind: 'input', name: 'a' }, 1);
  assert.deepEqual(resized, { ok: true, source: 'chip Main(a, b) -> out:\n    out = b\n' });
});
