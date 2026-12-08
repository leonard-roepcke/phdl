import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultChip, definesChip } from './chip-locator.ts';

test('chips are found in every language', () => {
  assert.equal(defaultChip('# top: B\nchip A() -> x:\nchip B() -> y:\n', 'phdl'), 'B');
  assert.equal(defaultChip('// CHIP Hidden {\n/* CHIP Also {\n*/\nCHIP And {\n}\nCHIP Or {}', 'hdl'), 'And');
  assert.equal(defaultChip('-- entity Hidden is\nENTITY \\Not\\ IS\nend;\nentity alu is', 'vhdl'), 'Not');
  assert.ok(definesChip('entity alu is\nend entity;', 'ALU', 'vhdl'));
  assert.ok(!definesChip('CHIP And {}', 'and', 'hdl'));
});
