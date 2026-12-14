import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSuite } from './runner.ts';
import { parseTests } from './parse.ts';
import type { Engine } from '../engine/types.ts';

function counterEngine(): { engine: Engine; compiles: () => number } {
  let count = 0;
  let compiles = 0;
  const compiled = { ok: true, top: 'Counter', inputs: [], outputs: [{ name: 'count', width: 4 }], clock: null, chips: [], signals: [], stats: {}, warnings: [] };
  const fake = {
    compileLang: async () => {
      compiles += 1;
      count = 0;
      return compiled;
    },
    step: async (steps: number) => {
      count = (count + steps) % 16;
    },
    reset: async () => {
      count = 0;
    },
    setInput: async () => undefined,
    view: async () => ({ ports: [{ name: 'count', width: 4, value: count.toString(16) }] }),
  };
  return { engine: fake as unknown as Engine, compiles: () => compiles };
}

const SUITE = parseTests(`test Counter "a":
    step 3
    assert count == 3

test Counter "b":
    step 5
    assert count == 5

test Counter "c":
    step 17
    assert count == 1
`);

test('runSuite passes each test from a fresh compile', async () => {
  const { engine } = counterEngine();
  const outcome = await runSuite(engine, { lang: 0, source: '' }, SUITE);
  assert.deepEqual(outcome.results.map((result) => result.failure), [null, null, null]);
});

test('runSuite stops when a newer run replaces it, so two runs never share the engine', async () => {
  const { engine, compiles } = counterEngine();
  let checks = 0;
  const outcome = await runSuite(engine, { lang: 0, source: '' }, SUITE, () => ++checks > 1);
  assert.equal(outcome.results.length, 1);
  assert.equal(compiles(), 1);
});
