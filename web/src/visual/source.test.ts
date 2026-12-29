import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withoutSpareWires } from './source.ts';

test('only wires that are used before their definition stay declared', () => {
  const source = [
    'chip Main(a[8]) -> out[8]:',
    '    or1: Wire',
    '    late: Wire[8]',
    '    part: Wire[8]',
    '    or1 = or_(a, late)',
    '    late = reg(or1)',
    '    part[0] = a[0]',
    '    out = or1',
  ];
  assert.equal(withoutSpareWires(source.join('\n')), source.filter((line) => line !== '    or1: Wire').join('\n'));
});
