import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pinched } from './transform.ts';

test('a pinch zooms around the fingers and follows them', () => {
  const origin = { scale: 1, tx: 0, ty: 0 };
  const from: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 100, y: 100 }, { x: 200, y: 100 }];
  assert.deepEqual(pinched(origin, from, [{ x: 50, y: 100 }, { x: 250, y: 100 }]), { scale: 2, tx: -150, ty: -100 });
  assert.deepEqual(pinched(origin, from, [{ x: 110, y: 120 }, { x: 210, y: 120 }]), { scale: 1, tx: 10, ty: 20 });
});
