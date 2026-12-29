import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadWasmCore } from '../engine/wasm-core.ts';
import type { Engine } from '../engine/types.ts';
import { addPart, connect, type EditResult } from '../visual/edit.ts';
import { checkLevel } from './check.ts';
import { LEVELS, emptyChip, solvedChip, withLevel } from './levels.ts';

const wasm = readFileSync(new URL('../../public/phdl_engine.wasm', import.meta.url));
const core = await loadWasmCore(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer);
const engine = {
  compileLang: async (lang: number, source: string, top: string) => core.compileLang(lang, source, top),
  setInput: async (name: string, hex: string, width: number) => void core.setInput(name, hex, width),
  step: async (count: number) => void core.cycle(count),
  view: async (path: string) => core.view(path),
} as Pick<Engine, 'compileLang' | 'setInput' | 'step' | 'view'>;

for (const level of LEVELS) {
  const fresh = withLevel('', level);

  test(`${level.chip}: the reference solution passes every row`, async () => {
    const source = fresh.replace(emptyChip(level), solvedChip(level));
    const compiled = core.compileLang(0, source, level.chip);
    assert.ok(compiled.ok, JSON.stringify(compiled));
    assert.deepEqual(await checkLevel(engine, 0, source, level), level.rows.map(() => true));
  });

  test(`${level.chip}: the empty start compiles and is not solved yet`, async () => {
    const compiled = core.compileLang(0, fresh, level.chip);
    assert.ok(compiled.ok, JSON.stringify(compiled));
    assert.ok((await checkLevel(engine, 0, fresh, level))?.includes(false));
  });
}

test('the path keeps chips the player already built', () => {
  const own = 'chip Not(a) -> x:\n    x = ~a';
  const source = withLevel(own, LEVELS[2]);
  assert.ok(source.startsWith(own));
  assert.equal(source.match(/chip Not\(/g)?.length, 1);
  assert.equal(withLevel(source, LEVELS[2]), source);
});

test('feedback drawn in the visual editor declares its wire with the right width', () => {
  const level = LEVELS.find((candidate) => candidate.chip === 'Counter')!;
  const steps: ((source: string) => EditResult)[] = [
    (source) => addPart(source, 'Counter', 'Add8', 2),
    (source) => addPart(source, 'Counter', 'Reg8', 1),
    (source) => connect(source, 'Counter', 'add81', { kind: 'arg', name: 'reg81', index: 0 }, 8),
    (source) => connect(source, 'Counter', 'reg81', { kind: 'arg', name: 'add81', index: 0 }, 8),
  ];
  const source = steps.reduce((current, step) => {
    const result = step(current);
    assert.ok(result.ok);
    return result.source;
  }, withLevel('', level));
  assert.match(source, /reg81: Wire\[8\]/);
  assert.ok(core.compileLang(0, source, 'Counter').ok);
});

test('feedback from a chip with two outputs goes through its own wire', () => {
  const source = 'chip Pair(d) -> (p, q):\n    p = reg(d)\n    q = ~p\n\nchip Loop(a) -> x:\n    x = a\n    gate1 = nand(a, _)\n    pair1 = Pair(gate1)\n';
  const result = connect(source, 'Loop', 'pair1.q', { kind: 'arg', name: 'gate1', index: 1 });
  assert.ok(result.ok);
  assert.ok(core.compileLang(0, result.source, 'Loop').ok, result.source);
});
