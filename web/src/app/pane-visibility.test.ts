import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_VISIBLE, START_PANES, parseVisibility, withPane, withPaneToggled } from './pane-visibility.ts';

test('toggling hides and shows a pane without touching the others', () => {
  const hidden = withPaneToggled(ALL_VISIBLE, 'schematic');
  assert.deepEqual(hidden, { code: true, schematic: false, waveform: true });
  assert.deepEqual(withPaneToggled(hidden, 'schematic'), ALL_VISIBLE);
});

test('the last visible pane cannot be hidden', () => {
  const onlyCode = { code: true, schematic: false, waveform: false };
  assert.deepEqual(withPaneToggled(onlyCode, 'code'), onlyCode);
  assert.deepEqual(withPane(onlyCode, 'code', false), onlyCode);
});

test('stored visibility falls back to the calm start view when it is broken or empty', () => {
  assert.deepEqual(parseVisibility(null), START_PANES);
  assert.deepEqual(parseVisibility('x'), START_PANES);
  assert.deepEqual(parseVisibility({ code: false, schematic: false, waveform: false }), START_PANES);
  assert.deepEqual(parseVisibility({ waveform: false }), { code: true, schematic: true, waveform: false });
});
