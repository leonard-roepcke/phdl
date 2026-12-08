import type { PortInfo } from '../engine/types.ts';
import type { TestCase, TestStep, TestSuite } from './parse.ts';
import { fitWidth, unsigned, type ChipPorts, type PortTable } from './ports.ts';
import { vhdlName } from './vhdl-names.ts';

interface Bench {
  ports: PortInfo[];
  clock: string;
  mapsClock: boolean;
  widths: Map<string, number>;
}

function valuesOf(test: TestCase, name: string): bigint[] {
  return test.steps.flatMap((step) => ((step.kind === 'set' || step.kind === 'assert') && step.name === name ? [step.value] : []));
}

function usedPorts(test: TestCase): PortInfo[] {
  const names = [...new Set(test.steps.flatMap((step) => (step.kind === 'set' || step.kind === 'assert' ? [step.name] : [])))];
  return names.map((name) => ({ name, width: 0 }));
}

function benchOf(test: TestCase, known: ChipPorts | undefined): Bench {
  const declared = known ? [...known.inputs, ...known.outputs] : usedPorts(test);
  const ports = declared.map((port) => ({ name: port.name, width: fitWidth(port.width, valuesOf(test, port.name)) }));
  const clock = known?.clock ?? 'clk';
  return { ports, clock, mapsClock: Boolean(known?.clock), widths: new Map(ports.map((port) => [port.name, port.width])) };
}

export function vhdlLiteral(value: bigint, width: number): string {
  const plain = unsigned(value, width) & ((1n << BigInt(width)) - 1n);
  if (width === 1) return `'${plain}'`;
  if (width % 4 === 0) return `x"${plain.toString(16).toUpperCase().padStart(width / 4, '0')}"`;
  return `"${plain.toString(2).padStart(width, '0')}"`;
}

function signalLine(port: PortInfo): string {
  const type = port.width === 1 ? "std_logic := '0'" : `std_logic_vector(${port.width - 1} downto 0) := (others => '0')`;
  return `  signal ${vhdlName(port.name)} : ${type};`;
}

function clockPulse(clock: string): string {
  const name = vhdlName(clock);
  return `${name} <= '1'; wait for 5 ns; ${name} <= '0'; wait for 5 ns;`;
}

function stepLines(step: TestStep, bench: Bench): string[] {
  const width = (name: string) => bench.widths.get(name) ?? fitWidth(0, [step.kind === 'set' || step.kind === 'assert' ? step.value : 0n]);
  if (step.kind === 'reset') return ['-- phdl: reset'];
  if (step.kind === 'step' && step.count === 1) return [clockPulse(bench.clock)];
  if (step.kind === 'step') return [`for i in 1 to ${step.count} loop`, `  ${clockPulse(bench.clock)}`, 'end loop;'];
  const literal = vhdlLiteral(step.value, width(step.name));
  if (step.kind === 'set') return [`${vhdlName(step.name)} <= ${literal};`];
  const relation = step.equal ? '=' : '/=';
  const message = `${step.name} should ${step.equal ? 'be' : 'not be'} ${unsigned(step.value, width(step.name))}`;
  return [`assert ${vhdlName(step.name)} ${relation} ${literal} report "${message}" severity error;`];
}

function processBody(test: TestCase, bench: Bench): string[] {
  const lines: string[] = [];
  test.steps.forEach((step, i) => {
    lines.push(...stepLines(step, bench));
    const next = test.steps[i + 1];
    if (step.kind === 'set' && next?.kind !== 'set') lines.push('wait for 10 ns;');
  });
  return [...lines, 'wait;'].map((line) => `    ${line}`);
}

function portMap(bench: Bench): string {
  const names = [...bench.ports.map((port) => port.name), ...(bench.mapsClock ? [bench.clock] : [])];
  return names.map((name) => `${vhdlName(name)} => ${vhdlName(name)}`).join(', ');
}

function emitCase(test: TestCase, entity: string, known: ChipPorts | undefined): string[] {
  const bench = benchOf(test, known);
  const clockSignal = test.steps.some((step) => step.kind === 'step') || bench.mapsClock ? [signalLine({ name: bench.clock, width: 1 })] : [];
  return [
    'library ieee;',
    'use ieee.std_logic_1164.all;',
    '',
    `-- test "${test.title.replace(/"/g, "'")}"`,
    `entity ${entity} is`,
    'end entity;',
    '',
    `architecture test of ${entity} is`,
    ...bench.ports.map(signalLine),
    ...clockSignal,
    'begin',
    `  dut: entity work.${vhdlName(test.chip)} port map (${portMap(bench)});`,
    '',
    '  process',
    '  begin',
    ...processBody(test, bench),
    '  end process;',
    'end architecture;',
    '',
  ];
}

function entityNames(tests: TestCase[]): string[] {
  const seen = new Map<string, number>();
  return tests.map((test) => {
    const count = (seen.get(test.chip) ?? 0) + 1;
    seen.set(test.chip, count);
    return vhdlName(count === 1 ? `${test.chip}_tb` : `${test.chip}_tb_${count}`);
  });
}

export function emitVhdlTests(suite: TestSuite, ports: PortTable): string {
  const names = entityNames(suite.tests);
  return suite.tests.flatMap((test, i) => emitCase(test, names[i], ports.get(test.chip))).join('\n');
}
