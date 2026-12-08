import type { TestCase, TestStep, TestSuite } from './parse.ts';
import { fitWidth, unsigned, widthIn, type PortTable } from './ports.ts';

interface EmitColumn {
  name: string;
  width: number;
  format: 'B' | 'X';
  digits: number;
  cell: number;
}

type Row = Map<string, bigint>;

interface Emitted {
  script: string[];
  rows: { values: Row; current: Map<string, bigint> }[];
}

function columnsOf(test: TestCase, ports: PortTable): EmitColumn[] {
  const names: string[] = [];
  for (const step of test.steps) {
    const named = step.kind === 'set' || (step.kind === 'assert' && step.equal);
    if (named && !names.includes(step.name)) names.push(step.name);
  }
  return names.map((name) => {
    const values = test.steps.flatMap((step) => ((step.kind === 'set' || step.kind === 'assert') && step.name === name ? [step.value] : []));
    const width = fitWidth(widthIn(ports.get(test.chip), name), values);
    const format = width > 16 ? 'X' : 'B';
    const digits = format === 'X' ? Math.ceil(width / 4) : width;
    return { name, width, format, digits, cell: Math.max(name.length, digits + (width === 1 ? 6 : 2)) };
  });
}

function formatSpec(column: EmitColumn): string {
  return column.width === 1 ? `${column.name}%B3.1.3` : `${column.name}%${column.format}1.${column.digits}.1`;
}

function center(text: string, width: number): string {
  const left = Math.floor((width - text.length) / 2);
  return ' '.repeat(Math.max(0, left)) + text + ' '.repeat(Math.max(0, width - text.length - left));
}

function cellText(column: EmitColumn, value: bigint | undefined): string {
  if (value === undefined) return '*';
  const plain = unsigned(value, column.width) & ((1n << BigInt(column.width)) - 1n);
  return plain.toString(column.format === 'X' ? 16 : 2).toUpperCase().padStart(column.digits, '0');
}

function tableLine(cells: string[], columns: EmitColumn[]): string {
  return `|${cells.map((cell, i) => center(cell, columns[i].cell)).join('|')}|`;
}

function flush_inplace(emitted: Emitted, pending: Row, current: Map<string, bigint>): void {
  if (pending.size === 0) return;
  emitted.script.push('eval, output;');
  emitted.rows.push({ values: new Map(pending), current: new Map(current) });
  pending.clear();
}

function stepCommand(step: TestStep): string | null {
  if (step.kind === 'reset') return 'reset,';
  if (step.kind === 'step') return step.count === 1 ? 'tick, tock,' : `repeat ${step.count} {\n    tick, tock;\n}`;
  if (step.kind === 'set') return `set ${step.name} ${step.value},`;
  if (!step.equal) return `// phdl: assert ${step.name} != ${step.value}`;
  return null;
}

function emitSteps(test: TestCase): Emitted {
  const emitted: Emitted = { script: [], rows: [] };
  const pending: Row = new Map();
  const current = new Map<string, bigint>();
  for (const step of test.steps) {
    if (step.kind !== 'assert') flush_inplace(emitted, pending, current);
    if (step.kind === 'set') current.set(step.name, step.value);
    if (step.kind === 'assert' && step.equal) pending.set(step.name, step.value);
    const command = stepCommand(step);
    if (command) emitted.script.push(command);
  }
  flush_inplace(emitted, pending, current);
  return emitted;
}

function emitCase(test: TestCase, ports: PortTable): { tst: string[]; cmp: string[] } {
  const columns = columnsOf(test, ports);
  const emitted = emitSteps(test);
  const head = [
    `// test "${test.title.replace(/"/g, "'")}"`,
    `load ${test.chip}.hdl,`,
    `output-file ${test.chip}.out,`,
    `compare-to ${test.chip}.cmp,`,
    ...(columns.length > 0 ? [`output-list ${columns.map(formatSpec).join(' ')};`] : []),
    '',
  ];
  const setNames = new Set(test.steps.flatMap((step) => (step.kind === 'set' ? [step.name] : [])));
  const valueOf = (row: Emitted['rows'][number], name: string) => row.values.get(name) ?? (setNames.has(name) ? row.current.get(name) ?? 0n : undefined);
  const rows = emitted.rows.map((row) => tableLine(columns.map((column) => cellText(column, valueOf(row, column.name))), columns));
  const table = columns.length > 0 ? [tableLine(columns.map((column) => column.name), columns), ...rows] : [];
  return { tst: [...head, ...emitted.script, ''], cmp: table };
}

export function emitHdlTests(suite: TestSuite, ports: PortTable): { tst: string; cmp: string } {
  const cases = suite.tests.map((test) => emitCase(test, ports));
  return {
    tst: cases.flatMap((emitted) => emitted.tst).join('\n'),
    cmp: cases.filter((emitted) => emitted.cmp.length > 0).map((emitted) => `${emitted.cmp.join('\n')}\n`).join('\n'),
  };
}
