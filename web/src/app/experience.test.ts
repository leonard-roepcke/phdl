import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedWorkspace, has, parseExperience } from './experience.ts';

const EVERYTHING = { panes: { code: true, schematic: false, waveform: true }, bars: { topbar: true, statusbar: true } };

test('beginners only ever see the schematic', () => {
  assert.deepEqual(allowedWorkspace('beginner', EVERYTHING), { panes: { code: false, schematic: true, waveform: false }, bars: { topbar: false, statusbar: false } });
});

test('normal users keep their panes but get no gate count bar', () => {
  assert.deepEqual(allowedWorkspace('normal', EVERYTHING), { panes: EVERYTHING.panes, bars: { topbar: true, statusbar: false } });
});

test('pros get every tool but no beginner path', () => {
  assert.deepEqual(allowedWorkspace('pro', EVERYTHING), EVERYTHING);
  assert.equal(has('pro', 'path'), false);
  assert.equal(has('beginner', 'waveform'), false);
});

test('an unknown stored level counts as not chosen yet', () => {
  assert.equal(parseExperience('pro'), 'pro');
  assert.equal(parseExperience('wizard'), null);
  assert.equal(parseExperience(null), null);
});
