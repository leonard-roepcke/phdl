import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS } from './levels.ts';
import { NO_PROGRESS, nextChip, parseProgress, withSolved } from './progress.ts';

test('broken stored progress starts over, good progress survives', () => {
  assert.deepEqual(parseProgress(null), NO_PROGRESS);
  assert.deepEqual(parseProgress({ projectId: 'p', chip: 'Nope', solved: ['And', 'Nope', 3] }), { projectId: 'p', chip: 'Wire', solved: ['And'] });
});

test('next is the following unsolved puzzle, then the skipped ones, then nothing', () => {
  const solved = withSolved(withSolved(NO_PROGRESS, 'Wire'), 'And');
  assert.equal(nextChip(solved, 'Wire'), 'Not');
  assert.equal(nextChip(solved, 'And'), 'Or');
  const last = LEVELS.reduce((progress, level) => (level.chip === 'Not' ? progress : withSolved(progress, level.chip)), NO_PROGRESS);
  assert.equal(nextChip(last, 'Computer'), 'Not');
  assert.equal(nextChip(withSolved(last, 'Not'), 'Computer'), null);
});

test('solving a puzzle twice counts once', () => {
  assert.deepEqual(withSolved(withSolved(NO_PROGRESS, 'Not'), 'Not').solved, ['Not']);
});
