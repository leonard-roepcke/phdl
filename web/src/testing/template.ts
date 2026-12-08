import type { CompileSuccess } from '../engine/types.ts';
import type { Lang, ProjectFiles } from '../files/project.ts';
import type { TestCase, TestStep } from './parse.ts';
import { portTable } from './ports.ts';
import { emitSuite } from './translate.ts';

const PHDL_HEADER = [
  '# Each test simulates one chip from the design, starting from a fresh state.',
  '#   name = value, …       set inputs (decimal, 0x.., 0b..)',
  '#   step / step N          advance the clock',
  '#   reset                  reset all registers',
  '#   assert name == value   check an output (or !=)',
  '#   use "other.phdl"        test a different design file',
];

const HDL_HEADER = [
  '// Nand2Tetris test script. The expected values live in the .cmp file (Compare tab).',
  '//   set a %B0101, eval, output;   set inputs, then compare one row',
  '//   tick, tock,                   one clock cycle (repeat N { ... } loops)',
  '//   reset,                        reset all registers (phdl extension)',
];

const VHDL_HEADER = [
  '-- VHDL testbench: one entity per test case. Supported inside the process:',
  "--   a <= '1'; b <= x\"0F\";        set inputs",
  "--   clk <= '1'; wait for 5 ns; clk <= '0'; wait for 5 ns;   one clock cycle",
  '--   assert out = \'1\' report "..." severity error;   check an output (or /=)',
];

function zeroCase(design: CompileSuccess | null): TestCase {
  if (!design) return { chip: 'Main', title: 'describe what it does', line: 1, steps: [{ kind: 'set', line: 1, name: 'a', value: 0n }, { kind: 'assert', line: 1, name: 'out', equal: true, value: 0n }] };
  const inputs = design.inputs.filter((port) => port.name !== design.clock);
  const steps: TestStep[] = [
    ...inputs.map((port): TestStep => ({ kind: 'set', line: 1, name: port.name, value: 0n })),
    ...(design.clock ? [{ kind: 'step', line: 1, count: 1 } as TestStep] : []),
    ...design.outputs.map((port): TestStep => ({ kind: 'assert', line: 1, name: port.name, equal: true, value: 0n })),
  ];
  return { chip: design.top, title: 'all zero', line: 1, steps };
}

function headerFor(lang: Lang, projectName: string): string[] {
  if (lang === 'hdl') return [`// Tests for ${projectName}. Press Ctrl+Enter or "Run tests" to run them.`, ...HDL_HEADER, ''];
  if (lang === 'vhdl') return [`-- Tests for ${projectName}. Press Ctrl+Enter or "Run tests" to run them.`, ...VHDL_HEADER, ''];
  return [`# Tests for ${projectName}. Press Ctrl+Enter or "Run tests" to run them.`, ...PHDL_HEADER, ''];
}

export function testTemplate(lang: Lang, projectName: string, design: CompileSuccess | null): Partial<ProjectFiles> {
  const suite = { design: null, designLine: 1, tests: [zeroCase(design)], errors: [] };
  const emitted = emitSuite(lang, suite, portTable(design));
  const header = headerFor(lang, projectName).join('\n');
  if (lang === 'hdl') return { tst: `${header}\n${emitted.tst ?? ''}`, cmp: emitted.cmp ?? '' };
  if (lang === 'vhdl') return { vhdlTest: `${header}\n${emitted.vhdlTest ?? ''}` };
  return { phdlTest: `${header}\n${emitted.phdlTest ?? ''}` };
}
