import type {
  CompileResult,
  EngineCore,
  TranslateResult,
  HistoryChunk,
  SchematicView,
  SimState,
} from './types';
import { parseHex, splitU64 } from '../util/hex';

interface RawExports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  dealloc(ptr: number, len: number): void;
  compile(ptr: number, len: number): number;
  compile_lang(lang: number, srcPtr: number, srcLen: number, topPtr: number, topLen: number): number;
  translate(from: number, to: number, ptr: number, len: number): number;
  set_input(ptr: number, len: number, lo: number, hi: number): number;
  set_input_bits(namePtr: number, nameLen: number, hexPtr: number, hexLen: number): number;
  cycle(count: number): number;
  reset(): void;
  state(): number;
  view(ptr: number, len: number): number;
  history(from: number): number;
  bench(cycles: number): number;
  set_gate_delay(on: number): void;
  out_ptr(): number;
  out_len(): number;
}

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function looksLikeWasm(bytes: ArrayBuffer): boolean {
  const head = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
  return WASM_MAGIC.every((byte, i) => head[i] === byte);
}

function stubImports(module: WebAssembly.Module): WebAssembly.Imports {
  const imports: Record<string, Record<string, WebAssembly.ImportValue>> = {};
  for (const entry of WebAssembly.Module.imports(module)) {
    if (entry.kind !== 'function') continue;
    imports[entry.module] ??= {};
    imports[entry.module][entry.name] = () => 0;
  }
  return imports;
}

export async function loadWasmCore(bytes: ArrayBuffer): Promise<WasmCore> {
  const module = await WebAssembly.compile(bytes);
  const instance = await WebAssembly.instantiate(module, stubImports(module));
  return new WasmCore(instance.exports as unknown as RawExports);
}

export class WasmCore implements EngineCore {
  readonly kind = 'wasm' as const;

  constructor(private readonly raw: RawExports) {}

  compile(source: string): CompileResult {
    this.withString(source, (ptr, len) => this.raw.compile(ptr, len));
    return this.readJson<CompileResult>();
  }

  compileLang(lang: number, source: string, top: string): CompileResult {
    this.withString(source, (srcPtr, srcLen) =>
      this.withString(top, (topPtr, topLen) => this.raw.compile_lang(lang, srcPtr, srcLen, topPtr, topLen)),
    );
    return this.readJson<CompileResult>();
  }

  translate(from: number, to: number, source: string): TranslateResult {
    this.withString(source, (ptr, len) => this.raw.translate(from, to, ptr, len));
    return this.readJson<TranslateResult>();
  }

  setInput(name: string, hexValue: string, width: number): boolean {
    if (width <= 64) {
      const { lo, hi } = splitU64(parseHex(hexValue));
      return this.withString(name, (ptr, len) => this.raw.set_input(ptr, len, lo, hi)) === 1;
    }
    const digits = hexValue.replace(/^0x/, '');
    return this.withString(name, (namePtr, nameLen) =>
      this.withString(digits, (hexPtr, hexLen) =>
        this.raw.set_input_bits(namePtr, nameLen, hexPtr, hexLen),
      ),
    ) === 1;
  }

  cycle(count: number): boolean {
    return this.raw.cycle(count) === 1;
  }

  reset(): void {
    this.raw.reset();
  }

  state(): SimState {
    this.raw.state();
    return this.readJson<SimState>();
  }

  view(path: string): SchematicView | null {
    const ok = this.withString(path, (ptr, len) => this.raw.view(ptr, len));
    if (ok !== 1) return null;
    return this.readJson<SchematicView>();
  }

  history(from: number): HistoryChunk {
    this.raw.history(from);
    return this.readJson<HistoryChunk>();
  }

  bench(cycles: number): { cycles: number; gate_evals: number } {
    this.raw.bench(cycles);
    return this.readJson<{ cycles: number; gate_evals: number }>();
  }

  setGateDelay(on: boolean): void {
    this.raw.set_gate_delay(on ? 1 : 0);
  }

  private withString(text: string, call: (ptr: number, len: number) => number): number {
    const bytes = encoder.encode(text);
    const len = Math.max(1, bytes.length);
    const ptr = this.raw.alloc(len);
    new Uint8Array(this.raw.memory.buffer, ptr, bytes.length).set(bytes);
    try {
      return call(ptr, bytes.length);
    } finally {
      this.raw.dealloc(ptr, len);
    }
  }

  private readJson<T>(): T {
    const ptr = this.raw.out_ptr();
    const len = this.raw.out_len();
    const text = decoder.decode(new Uint8Array(this.raw.memory.buffer, ptr, len));
    return JSON.parse(text) as T;
  }
}
