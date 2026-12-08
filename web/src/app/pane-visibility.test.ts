import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_VISIBLE, parseVisibility, withPane, withPaneToggled } from './pane-visibility.ts';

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

test('stored visibility falls back to all panes when it is broken or empty', () => {
  assert.deepEqual(parseVisibility(null), ALL_VISIBLE);
  assert.deepEqual(parseVisibility('x'), ALL_VISIBLE);
  assert.deepEqual(parseVisibility({ code: false, schematic: false, waveform: false }), ALL_VISIBLE);
  assert.deepEqual(parseVisibility({ waveform: false }), { code: true, schematic: true, waveform: false });
});
