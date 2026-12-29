import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYBOARD_MEMORY_MS, isPhysicalKey, wantsTouchKeys } from './keyboard-presence.ts';

test('touch keys appear only for touch without a recently used keyboard', () => {
  assert.equal(wantsTouchKeys({ touching: true, lastKeyAt: null }, 0), true);
  assert.equal(wantsTouchKeys({ touching: false, lastKeyAt: null }, 0), false);
  assert.equal(wantsTouchKeys({ touching: true, lastKeyAt: 1000 }, 2000), false);
  assert.equal(wantsTouchKeys({ touching: true, lastKeyAt: 0 }, KEYBOARD_MEMORY_MS + 1), true);
});

test('keys of an on-screen system keyboard are not a physical keyboard', () => {
  assert.equal(isPhysicalKey({ code: 'KeyA', key: 'a' }), true);
  assert.equal(isPhysicalKey({ code: '', key: 'Unidentified' }), false);
});
