import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTests } from './parse.ts';
import { emitPhdlTests } from './phdl-emit.ts';
import { emitHdlTests } from './tst-emit.ts';
import { parseHdlTests } from './tst-parse.ts';
import { emitVhdlTests } from './vhdl-tb-emit.ts';
import { parseVhdlTests } from './vhdl-tb-parse.ts';
import { suiteShape } from './shape.ts';
import type { PortTable } from './ports.ts';

const PHDL = `test Adder4 "adds":
    a = 3, b = 4
    assert sum == 7, cout == 0
    step 3
    assert sum != 2
    reset
    a = 15, b = 1
    assert sum == 0, cout == 1

test Counter:
    step
    assert out == 1
`;

const PORTS: PortTable = new Map([
  ['Adder4', { inputs: [{ name: 'a', width: 4 }, { name: 'b', width: 4 }], outputs: [{ name: 'sum', width: 4 }, { name: 'cout', width: 1 }], clock: null }],
  ['Counter', { inputs: [], outputs: [{ name: 'out', width: 8 }], clock: 'clk' }],
]);

test('phdl tests survive emit and parse', () => {
  const suite = parseTests(PHDL);
  const again = parseTests(emitPhdlTests(suite, PORTS));
  assert.deepEqual(again.errors, []);
  assert.deepEqual(suiteShape(again), suiteShape(suite));
});

test('tst and cmp round trip keeps every step', () => {
  const suite = parseTests(PHDL);
  const emitted = emitHdlTests(suite, PORTS);
  const again = parseHdlTests(emitted.tst, emitted.cmp);
  assert.deepEqual([...again.errors, ...(again.compareErrors ?? [])], []);
  assert.deepEqual(suiteShape(again), suiteShape(suite));
  assert.match(emitted.tst, /load Adder4\.hdl/);
  assert.match(emitted.cmp, /\|\s+a\s+\|\s+b\s+\|\s+sum\s+\|\s+cout\s+\|/);
});

test('a hand written N2T script maps outputs to compare rows', () => {
  const tst = `// test "and gate"
load And.hdl, output-file And.out, compare-to And.cmp,
output-list a%B3.1.3 b%B3.1.3 out%B3.1.3;
set a 0, set b %B1, eval, output;
/* block
comment */ set a 1,
eval,
output;
repeat 2 { tick, tock; }
output;
`;
  const cmp = '|   a   |   b   |  out  |\n|   0   |   1   |   0   |\n|   1   |   1   |   *   |\n|   1   |   1   |   1   |\n';
  const suite = parseHdlTests(tst, cmp);
  assert.deepEqual(suite.errors, []);
  assert.deepEqual(suiteShape(suite), [{ chip: 'And', title: 'and gate', steps: [
    { kind: 'set', name: 'a', value: 0n },
    { kind: 'set', name: 'b', value: 1n },
    { kind: 'assert', name: 'out', equal: true, value: 0n },
    { kind: 'set', name: 'a', value: 1n },
    { kind: 'step', count: 2 },
    { kind: 'assert', name: 'out', equal: true, value: 1n },
  ] }]);
  const assertion = suite.tests[0].steps[2];
  assert.equal(assertion.kind === 'assert' ? assertion.compareLine : 0, 2);
});

test('a missing compare row is reported on the output line', () => {
  const suite = parseHdlTests('load Not.hdl, output-list in out;\neval, output;\noutput;\n', '| in | out |\n| 0 | 1 |\n');
  assert.equal(suite.errors[0]?.line, 3);
});

test('VHDL testbench round trip keeps every step', () => {
  const suite = parseTests(PHDL);
  const emitted = emitVhdlTests(suite, PORTS);
  const again = parseVhdlTests(emitted);
  assert.deepEqual(again.errors, []);
  assert.deepEqual(suiteShape(again), suiteShape(suite));
});

test('a hand written testbench with extended identifiers and a loop', () => {
  const source = `library ieee;
use ieee.std_logic_1164.all;
-- test "inverts"
entity Not_tb is end entity;
architecture test of Not_tb is
begin
  dut: entity work.\\Not\\ port map (\\in\\ => x, \\out\\ => y, clk => clk);
  process begin
    x <= '1'; wait for 10 ns;
    assert y = '0' report "y" severity error;
    for i in 1 to 3 loop clk <= '1'; wait for 5 ns; clk <= '0'; wait for 5 ns; end loop;
    assert (y /= x"1");
    wait;
  end process;
end architecture;
`;
  const suite = parseVhdlTests(source);
  assert.deepEqual(suite.errors, []);
  assert.deepEqual(suiteShape(suite), [{ chip: 'Not', title: 'inverts', steps: [
    { kind: 'set', name: 'in', value: 1n },
    { kind: 'assert', name: 'out', equal: true, value: 0n },
    { kind: 'step', count: 3 },
    { kind: 'assert', name: 'out', equal: false, value: 1n },
  ] }]);
});

test('reserved VHDL names are escaped in testbenches', () => {
  const ports: PortTable = new Map([['Inv', { inputs: [{ name: 'in', width: 1 }], outputs: [{ name: 'out', width: 1 }], clock: null }]]);
  const emitted = emitVhdlTests(parseTests('test Inv:\n    in = 1\n    assert out == 0\n'), ports);
  assert.match(emitted, /\\in\\ <= '1';/);
  assert.match(emitted, /port map \(\\in\\ => \\in\\, \\out\\ => \\out\\\)/);
});
