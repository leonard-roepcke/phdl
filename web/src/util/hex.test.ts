import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decimalDigits, formatDecimal, parseHex, parseUserNumber } from './hex.ts';

test('values are shown and read as decimal', () => {
  assert.equal(formatDecimal(parseHex('0xff')), '255');
  assert.equal(parseUserNumber('10', 8), 10n);
  assert.equal(decimalDigits(8), 3);
  assert.equal(formatDecimal(2n ** 100n), '126765060…703205376');
});
