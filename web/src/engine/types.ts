export interface PortInfo {
  name: string;
  width: number;
}

export interface ChipPort {
  name: string;
  width: number | string;
}

export interface ChipInfo {
  name: string;
  inputs: ChipPort[];
  outputs: ChipPort[];
  params: (string | { name: string; default?: number | null })[];
  line?: number;
}

export type SignalKind = 'input' | 'output' | 'wire' | 'local' | 'reg';

export interface SignalInfo extends PortInfo {
  kind: SignalKind;
}

export interface CompileStats {
  gates: number;
  regs: number;
  mem_bits: number;
  nets: number;
  depth: number;
  instances: number;
  cyclic_sccs: number;
}

export interface SourceMessage {
  line: number;
  col: number;
  end_col?: number;
  msg: string;
}

export interface CompileSuccess {
  ok: true;
  top: string;
  chips: ChipInfo[];
  inputs: PortInfo[];
  outputs: PortInfo[];
  clock?: string | null;
  signals: SignalInfo[];
  stats: CompileStats;
  warnings: SourceMessage[];
}

export interface CompileFailure {
  ok: false;
  errors: SourceMessage[];
  warnings?: SourceMessage[];
}

export type CompileResult = CompileSuccess | CompileFailure;

export type TranslateResult = { ok: true; text: string } | CompileFailure;

export interface SimState {
  cycle: number;
  oscillating: boolean;
  values: Record<string, string>;
  settle_iters?: number;
}

export interface ViewPort extends PortInfo {
  dir: 'in' | 'out';
  value?: string;
}

export interface ViewNode {
  id: string;
  kind: string;
  label?: string;
  chip?: string;
  op?: string;
  name?: string | null;
  path?: string;
  inputs: PortInfo[];
  outputs: (PortInfo & { value?: string })[];
}

export interface EdgeEnd {
  node: string;
  port: string;
}

export interface ViewEdge {
  from: EdgeEnd;
  to: EdgeEnd;
  width: number;
  value?: string;
  label?: string;
}

export interface SchematicView {
  path: string;
  chip: string;
  ports: ViewPort[];
  nodes: ViewNode[];
  edges: ViewEdge[];
}

export interface HistorySample {
  cycle: number;
  v: string[];
}

export interface HistoryChunk {
  from: number;
  to: number;
  signals: string[];
  widths: number[];
  samples: HistorySample[];
}

export interface BenchResult {
  cycles: number;
  gate_evals: number;
  ms: number;
}

export type EngineKind = 'wasm' | 'mock';

export type RunSpeed = number | 'max';

export interface EngineCore {
  readonly kind: EngineKind;
  compile(source: string): CompileResult;
  compileLang(lang: number, source: string, top: string): CompileResult;
  translate(from: number, to: number, source: string): TranslateResult;
  setInput(name: string, hexValue: string, width: number): boolean;
  cycle(count: number): boolean;
  reset(): void;
  state(): SimState;
  view(path: string): SchematicView | null;
  history(from: number): HistoryChunk;
  bench(cycles: number): { cycles: number; gate_evals: number };
  setGateDelay(on: boolean): void;
}

export interface TickEvent {
  state: SimState;
  view: SchematicView | null;
  history: HistoryChunk | null;
  hz: number;
  running: boolean;
}

export interface Engine {
  readonly kind: EngineKind;
  compile(source: string): Promise<CompileResult>;
  compileLang(lang: number, source: string, top: string): Promise<CompileResult>;
  translate(from: number, to: number, source: string): Promise<TranslateResult>;
  setInput(name: string, hexValue: string, width: number): Promise<void>;
  step(count: number): Promise<void>;
  reset(): Promise<void>;
  view(path: string): Promise<SchematicView | null>;
  bench(cycles: number): Promise<BenchResult>;
  setGateDelay(on: boolean): Promise<void>;
  run(speed: RunSpeed): void;
  pause(): void;
  watch(path: string): void;
  onTick(listener: (event: TickEvent) => void): void;
}
