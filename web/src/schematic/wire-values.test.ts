import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_WIRE_VALUES, parseWireValues, showsWireValues } from './wire-values.ts';

test('auto shows wire values up to the limit and hides them above it', () => {
  assert.equal(showsWireValues({ mode: 'auto', limit: 100 }, 100), true);
  assert.equal(showsWireValues({ mode: 'auto', limit: 100 }, 101), false);
});

test('on and off ignore the number of wires', () => {
  assert.equal(showsWireValues({ mode: 'on', limit: 0 }, 5000), true);
  assert.equal(showsWireValues({ mode: 'off', limit: 100 }, 1), false);
});

test('stored settings survive, broken ones fall back to auto', () => {
  assert.deepEqual(parseWireValues({ mode: 'off', limit: 40 }), { mode: 'off', limit: 40 });
  assert.deepEqual(parseWireValues(null), DEFAULT_WIRE_VALUES);
  assert.deepEqual(parseWireValues({ mode: 'sometimes', limit: -3 }), DEFAULT_WIRE_VALUES);
  assert.deepEqual(parseWireValues({ mode: 'auto', limit: Number.NaN }), DEFAULT_WIRE_VALUES);
});
