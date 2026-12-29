import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boundsOf, keepVisible, wireBoxes } from './visible.ts';

const block = { left: 0, top: 0, width: 100, height: 50 };

test('a view that shows a block stays as it is', () => {
  const transform = { scale: 1, tx: 300, ty: 200 };
  assert.equal(keepVisible(transform, [block], 800, 600), transform);
});

test('scrolling past the last block stops with its edge still on screen', () => {
  assert.deepEqual(keepVisible({ scale: 1, tx: -5000, ty: 200 }, [block], 800, 600), { scale: 1, tx: -60, ty: 200 });
  assert.deepEqual(keepVisible({ scale: 1, tx: 300, ty: 9000 }, [block], 800, 600), { scale: 1, tx: 300, ty: 560 });
});

test('the nearest block is the one that stays', () => {
  const far = { ...block, left: 10000 };
  assert.deepEqual(keepVisible({ scale: 1, tx: -9000, ty: 0 }, [block, far], 800, 600), { scale: 1, tx: -9240, ty: 0 });
});

test('an empty design does not limit the view', () => {
  const transform = { scale: 1, tx: -5000, ty: 0 };
  assert.equal(keepVisible(transform, [], 800, 600), transform);
});

test('a wire counts as visible along its whole length but not beside its curve', () => {
  const boxes = wireBoxes('M0,0 C1000,0 1000,2000 2000,2000');
  const onWire = { scale: 1, tx: -900, ty: -900 };
  assert.equal(keepVisible(onWire, boxes, 200, 200), onWire);
  const beside = { scale: 1, tx: -100, ty: -1700 };
  assert.notEqual(keepVisible(beside, boxes, 200, 200), beside);
});

test('the fitted area is exactly what is drawn, plus a margin', () => {
  assert.deepEqual(boundsOf([block, { left: -50, top: 100, width: 10, height: 10 }], 20), { left: -70, top: -20, width: 190, height: 150 });
});
