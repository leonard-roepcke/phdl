import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildWavePalette, type TokenReader } from './palette.ts';

const tokens: Record<string, string> = {
  '--mn-surface': ' #fff ',
  '--mn-surface-2': '#eee',
  '--mn-ink': '#111',
  '--mn-muted': '#666',
  '--mn-line': '#ddd',
  '--mn-line-strong': '#bbb',
  '--mn-success': '#0a0',
  '--mn-info': '#00a',
  '--mn-warning': '#a60',
  '--mn-on-status': '#fff',
  '--mn-font-sans': 'Sans X',
  '--mn-font-mono': 'Mono X',
};

const read: TokenReader = (name) => tokens[name] ?? '';

test('waveform palette maps signal roles onto plain theme tokens', () => {
  const palette = buildWavePalette(read);
  assert.deepEqual(palette.high, { color: '#0a0', alpha: 1 });
  assert.deepEqual(palette.bus, { color: '#00a', alpha: 1 });
  assert.deepEqual(palette.cursor, { color: '#a60', alpha: 1 });
  assert.deepEqual(palette.text, { color: '#111', alpha: 1 });
  assert.deepEqual(palette.textDim, { color: '#666', alpha: 1 });
  assert.deepEqual(palette.background, { color: '#eee', alpha: 1 });
  assert.deepEqual(palette.grid, { color: '#ddd', alpha: 1 });
  assert.deepEqual(palette.ruler, { color: '#fff', alpha: 1 });
});

test('translucent roles reuse the solid token with a lower alpha', () => {
  const palette = buildWavePalette(read);
  assert.equal(palette.highFill.color, palette.high.color);
  assert.ok(palette.highFill.alpha < 1);
  assert.equal(palette.low.color, palette.high.color);
  assert.ok(palette.low.alpha < 1 && palette.low.alpha > palette.highFill.alpha);
  assert.equal(palette.busFill.color, palette.bus.color);
  assert.ok(palette.cursorBand.alpha < 1);
});

test('fonts come from tokens and fall back to generic families when missing', () => {
  assert.equal(buildWavePalette(read).fontMono, 'Mono X');
  const empty = buildWavePalette(() => '');
  assert.equal(empty.fontSans, 'sans-serif');
  assert.equal(empty.fontMono, 'monospace');
});
