import type {
  ChipInfo,
  CompileResult,
  EngineCore,
  HistoryChunk,
  HistorySample,
  PortInfo,
  SchematicView,
  SignalInfo,
  SimState,
  SourceMessage,
  TranslateResult,
  ViewEdge,
  ViewNode,
} from './types';
import { formatHex, parseHex } from '../util/hex';

const HISTORY_CAP = 10_000;

const SIGNALS: SignalInfo[] = [
  { name: 'a', width: 4, kind: 'input' },
  { name: 'b', width: 4, kind: 'input' },
  { name: 'cin', width: 1, kind: 'input' },
  { name: 'sum', width: 4, kind: 'output' },
  { name: 'cout', width: 1, kind: 'output' },
  { name: 'ticks', width: 8, kind: 'output' },
  { name: 'odd', width: 1, kind: 'local' },
];

interface MockValues {
  a: number;
  b: number;
  cin: number;
  ticks: number;
}

const port = (name: string, width: number): PortInfo => ({ name, width });

const edge = (
  from: [string, string],
  to: [string, string],
  width: number,
  value: number,
  label?: string,
): ViewEdge => ({
  from: { node: from[0], port: from[1] },
  to: { node: to[0], port: to[1] },
  width,
  value: formatHex(BigInt(value), width),
  ...(label ? { label } : {}),
});

const bit = (value: number, index: number): number => (value >> index) & 1;

function carryInto(values: MockValues, index: number): number {
  let carry = values.cin;
  for (let i = 0; i < index; i++) {
    const total = bit(values.a, i) + bit(values.b, i) + carry;
    carry = total >> 1;
  }
  return carry;
}

function sumOf(values: MockValues): number {
  return values.a + values.b + values.cin;
}

function parseChipSignatures(source: string): ChipInfo[] {
  const pattern = /^\s*chip\s+([A-Za-z_]\w*)\s*(\[[^\]]*\])?\s*\(([^)]*)\)\s*->\s*\(?([^):]*)\)?\s*:/gm;
  return [...source.matchAll(pattern)].map((match) => ({
    name: match[1],
    params: (match[2] ?? '').replace(/[[\]]/g, '').split(',').map((part) => part.trim()).filter(Boolean),
    inputs: parsePortList(match[3]),
    outputs: parsePortList(match[4]),
  }));
}

function parsePortList(text: string): PortInfo[] {
  return text.split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
    const widthMatch = /^(\w+)\s*\[\s*(\d+)\s*\]$/.exec(part);
    if (widthMatch) return port(widthMatch[1], Number(widthMatch[2]));
    const named = /^(\w+)/.exec(part);
    return port(named ? named[1] : part, part.includes('[') ? 8 : 1);
  });
}

function findUnbalanced(source: string): SourceMessage | null {
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const code = lines[i].replace(/#.*/, '');
    const opens = (code.match(/[([]/g) ?? []).length;
    const closes = (code.match(/[)\]]/g) ?? []).length;
    if (opens !== closes) {
      return { line: i + 1, col: 1, end_col: code.length + 1, msg: 'unbalanced brackets: expected matching ")" or "]"' };
    }
  }
  return null;
}

export class MockEngine implements EngineCore {
  readonly kind = 'mock' as const;
  private values: MockValues = { a: 0, b: 0, cin: 0, ticks: 0 };
  private cycleCount = 0;
  private samples: HistorySample[] = [];
  private sampleBase = 0;
  gateDelay = false;

  compile(source: string): CompileResult {
    const problem = findUnbalanced(source);
    if (problem) return { ok: false, errors: [problem] };
    const chips = parseChipSignatures(source);
    this.reset();
    return {
      ok: true,
      top: chips.at(-1)?.name ?? 'Top',
      chips,
      inputs: SIGNALS.filter((signal) => signal.kind === 'input').map(({ name, width }) => port(name, width)),
      outputs: SIGNALS.filter((signal) => signal.kind === 'output').map(({ name, width }) => port(name, width)),
      signals: SIGNALS,
      stats: { gates: 61, regs: 8, mem_bits: 0, nets: 94, depth: 11, instances: 9, cyclic_sccs: 0 },
      warnings: [],
    };
  }

  compileLang(lang: number, source: string, top: string): CompileResult {
    if (lang !== 0) return { ok: false, errors: [{ line: 1, col: 1, msg: 'the demo engine only understands phdl' }], warnings: [] };
    const result = this.compile(source);
    return result.ok && top ? { ...result, top } : result;
  }

  translate(from: number, to: number, source: string): TranslateResult {
    if (from === 0 && to === 0) return { ok: true, text: source };
    return { ok: false, errors: [{ line: 1, col: 1, msg: 'the demo engine cannot translate between languages' }], warnings: [] };
  }

  setInput(name: string, hexValue: string): boolean {
    if (name !== 'a' && name !== 'b' && name !== 'cin') return false;
    const mask = name === 'cin' ? 1 : 15;
    this.values = { ...this.values, [name]: Number(parseHex(hexValue)) & mask };
    this.record();
    return true;
  }

  cycle(count: number): boolean {
    for (let i = 0; i < count; i++) {
      this.values = { ...this.values, ticks: (this.values.ticks + 1) & 0xff };
      this.cycleCount++;
      if (count - i <= HISTORY_CAP) this.record();
    }
    return true;
  }

  reset(): void {
    this.values = { a: 0, b: 0, cin: 0, ticks: 0 };
    this.cycleCount = 0;
    this.samples = [];
    this.sampleBase = 0;
    this.record();
  }

  state(): SimState {
    return { cycle: this.cycleCount, oscillating: false, values: this.signalValues(), settle_iters: 2 };
  }

  view(path: string): SchematicView | null {
    if (path === '') return this.topView();
    if (path === 'Adder4_0') return this.adderView();
    const match = /^Adder4_0\/FullAdder_(\d)$/.exec(path);
    return match ? this.fullAdderView(path, Number(match[1])) : null;
  }

  history(from: number): HistoryChunk {
    const end = this.sampleBase + this.samples.length;
    const start = Math.max(from, this.sampleBase, end - HISTORY_CAP);
    return {
      from: start,
      to: end,
      signals: SIGNALS.map((signal) => signal.name),
      widths: SIGNALS.map((signal) => signal.width),
      samples: this.samples.slice(start - this.sampleBase),
    };
  }

  bench(cycles: number): { cycles: number; gate_evals: number } {
    this.cycle(cycles);
    return { cycles, gate_evals: cycles * 61 };
  }

  setGateDelay(on: boolean): void {
    this.gateDelay = on;
  }

  private signalValues(): Record<string, string> {
    const sum = sumOf(this.values);
    const raw: Record<string, number> = {
      a: this.values.a,
      b: this.values.b,
      cin: this.values.cin,
      sum: sum & 15,
      cout: sum >> 4,
      ticks: this.values.ticks,
      odd: [0, 1, 2, 3].reduce((acc, i) => acc ^ bit(sum, i), 0),
    };
    return Object.fromEntries(SIGNALS.map((signal) => [signal.name, formatHex(BigInt(raw[signal.name]), signal.width)]));
  }

  private record(): void {
    const values = this.signalValues();
    this.samples.push({ cycle: this.cycleCount, v: SIGNALS.map((signal) => values[signal.name]) });
    if (this.samples.length <= HISTORY_CAP * 2) return;
    const dropped = this.samples.length - HISTORY_CAP;
    this.samples = this.samples.slice(dropped);
    this.sampleBase += dropped;
  }

  private topView(): SchematicView {
    const { a: valueA, b: valueB, cin, ticks } = this.values;
    const sum = sumOf(this.values);
    const nodes: ViewNode[] = [
      { id: 'n0', kind: 'chip', label: 'Adder4_0', chip: 'Adder4', path: 'Adder4_0', inputs: [port('a', 4), port('b', 4), port('cin', 1)], outputs: [port('sum', 4), port('cout', 1)] },
      { id: 'n1', kind: 'const', label: '1', inputs: [], outputs: [port('out', 8)] },
      { id: 'n2', kind: 'add', op: '+', label: '+', inputs: [port('a', 8), port('b', 8)], outputs: [port('out', 8)] },
      { id: 'n3', kind: 'reg', label: 'reg', name: 'ticks', inputs: [port('d', 8)], outputs: [port('q', 8)] },
      { id: 'n4', kind: 'reduce', op: '^/', label: '^/', name: 'odd', inputs: [port('x', 4)], outputs: [port('out', 1)] },
    ];
    const edges = [
      edge(['in', 'a'], ['n0', 'a'], 4, valueA),
      edge(['in', 'b'], ['n0', 'b'], 4, valueB),
      edge(['in', 'cin'], ['n0', 'cin'], 1, cin),
      edge(['n0', 'sum'], ['out', 'sum'], 4, sum & 15),
      edge(['n0', 'cout'], ['out', 'cout'], 1, sum >> 4),
      edge(['n0', 'sum'], ['n4', 'x'], 4, sum & 15),
      edge(['n3', 'q'], ['n2', 'a'], 8, ticks),
      edge(['n1', 'out'], ['n2', 'b'], 8, 1),
      edge(['n2', 'out'], ['n3', 'd'], 8, (ticks + 1) & 0xff),
      edge(['n3', 'q'], ['out', 'ticks'], 8, ticks),
    ];
    return {
      path: '',
      chip: 'Top',
      ports: [
        { name: 'a', dir: 'in', width: 4, value: formatHex(BigInt(valueA), 4) },
        { name: 'b', dir: 'in', width: 4, value: formatHex(BigInt(valueB), 4) },
        { name: 'cin', dir: 'in', width: 1, value: formatHex(BigInt(cin), 1) },
        { name: 'sum', dir: 'out', width: 4, value: formatHex(BigInt(sum & 15), 4) },
        { name: 'cout', dir: 'out', width: 1, value: formatHex(BigInt(sum >> 4), 1) },
        { name: 'ticks', dir: 'out', width: 8, value: formatHex(BigInt(ticks), 8) },
      ],
      nodes,
      edges,
    };
  }

  private adderView(): SchematicView {
    const { a: valueA, b: valueB, cin } = this.values;
    const sum = sumOf(this.values);
    const nodes: ViewNode[] = [0, 1, 2, 3].map((i) => ({
      id: `n${i}`,
      kind: 'chip',
      label: `FullAdder_${i}`,
      chip: 'FullAdder',
      path: `Adder4_0/FullAdder_${i}`,
      inputs: [port('a', 1), port('b', 1), port('cin', 1)],
      outputs: [port('sum', 1), port('cout', 1)],
    }));
    const edges = [0, 1, 2, 3].flatMap((i) => [
      edge(['in', 'a'], [`n${i}`, 'a'], 1, bit(valueA, i), `a[${i}]`),
      edge(['in', 'b'], [`n${i}`, 'b'], 1, bit(valueB, i), `b[${i}]`),
      edge(i === 0 ? ['in', 'cin'] : [`n${i - 1}`, 'cout'], [`n${i}`, 'cin'], 1, carryInto(this.values, i)),
      edge([`n${i}`, 'sum'], ['out', 'sum'], 1, bit(sum, i), `sum[${i}]`),
    ]);
    return {
      path: 'Adder4_0',
      chip: 'Adder4',
      ports: [
        { name: 'a', dir: 'in', width: 4, value: formatHex(BigInt(valueA), 4) },
        { name: 'b', dir: 'in', width: 4, value: formatHex(BigInt(valueB), 4) },
        { name: 'cin', dir: 'in', width: 1, value: formatHex(BigInt(cin), 1) },
        { name: 'sum', dir: 'out', width: 4, value: formatHex(BigInt(sum & 15), 4) },
        { name: 'cout', dir: 'out', width: 1, value: formatHex(BigInt(sum >> 4), 1) },
      ],
      nodes,
      edges: [...edges, edge(['n3', 'cout'], ['out', 'cout'], 1, sum >> 4)],
    };
  }

  private fullAdderView(path: string, index: number): SchematicView {
    const inA = bit(this.values.a, index);
    const inB = bit(this.values.b, index);
    const carry = carryInto(this.values, index);
    const partial = inA ^ inB;
    const generate = inA & inB;
    const propagate = carry & partial;
    const gate = (id: string, op: string): ViewNode => ({ id, kind: op, op, inputs: [port('a', 1), port('b', 1)], outputs: [port('out', 1)] });
    return {
      path,
      chip: 'FullAdder',
      ports: [
        { name: 'a', dir: 'in', width: 1, value: formatHex(BigInt(inA), 1) },
        { name: 'b', dir: 'in', width: 1, value: formatHex(BigInt(inB), 1) },
        { name: 'cin', dir: 'in', width: 1, value: formatHex(BigInt(carry), 1) },
        { name: 'sum', dir: 'out', width: 1, value: formatHex(BigInt(partial ^ carry), 1) },
        { name: 'cout', dir: 'out', width: 1, value: formatHex(BigInt(generate | propagate), 1) },
      ],
      nodes: [gate('x0', 'xor'), gate('x1', 'xor'), gate('g0', 'and'), gate('g1', 'and'), gate('o0', 'or')],
      edges: [
        edge(['in', 'a'], ['x0', 'a'], 1, inA),
        edge(['in', 'b'], ['x0', 'b'], 1, inB),
        edge(['x0', 'out'], ['x1', 'a'], 1, partial, 't'),
        edge(['in', 'cin'], ['x1', 'b'], 1, carry),
        edge(['in', 'a'], ['g0', 'a'], 1, inA),
        edge(['in', 'b'], ['g0', 'b'], 1, inB),
        edge(['in', 'cin'], ['g1', 'a'], 1, carry),
        edge(['x0', 'out'], ['g1', 'b'], 1, partial),
        edge(['g0', 'out'], ['o0', 'a'], 1, generate),
        edge(['g1', 'out'], ['o0', 'b'], 1, propagate),
        edge(['x1', 'out'], ['out', 'sum'], 1, partial ^ carry),
        edge(['o0', 'out'], ['out', 'cout'], 1, generate | propagate),
      ],
    };
  }
}
