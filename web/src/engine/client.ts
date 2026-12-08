import type {
  BenchResult,
  CompileResult,
  Engine,
  EngineKind,
  RunSpeed,
  SchematicView,
  TickEvent,
  TranslateResult,
} from './types';
import type { CommandMessage, FromWorker, RequestMap, RequestType } from './protocol';

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

class WorkerEngine implements Engine {
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private listeners: ((event: TickEvent) => void)[] = [];
  private engineKind: EngineKind = 'mock';

  constructor(private readonly worker: Worker) {
    worker.onmessage = (event: MessageEvent<FromWorker>) => this.receive(event.data);
  }

  get kind(): EngineKind {
    return this.engineKind;
  }

  static async start(wasmUrl: string): Promise<{ engine: WorkerEngine; reason?: string }> {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const engine = new WorkerEngine(worker);
    const info = await engine.request('init', { wasmUrl });
    engine.engineKind = info.kind;
    return { engine, reason: info.reason };
  }

  compile(source: string): Promise<CompileResult> {
    return this.request('compile', { source });
  }

  compileLang(lang: number, source: string, top: string): Promise<CompileResult> {
    return this.request('compileLang', { lang, source, top });
  }

  translate(from: number, to: number, source: string): Promise<TranslateResult> {
    return this.request('translate', { from, to, source });
  }

  async setInput(name: string, hexValue: string, width: number): Promise<void> {
    await this.request('setInput', { name, hexValue, width });
  }

  async step(count: number): Promise<void> {
    await this.request('step', { count });
  }

  async reset(): Promise<void> {
    await this.request('reset', {});
  }

  view(path: string): Promise<SchematicView | null> {
    return this.request('view', { path });
  }

  bench(cycles: number): Promise<BenchResult> {
    return this.request('bench', { cycles });
  }

  async setGateDelay(on: boolean): Promise<void> {
    await this.request('setGateDelay', { on });
  }

  run(speed: RunSpeed): void {
    this.command({ kind: 'run', speed });
  }

  pause(): void {
    this.command({ kind: 'pause' });
  }

  watch(path: string): void {
    this.command({ kind: 'watch', path });
  }

  onTick(listener: (event: TickEvent) => void): void {
    this.listeners.push(listener);
  }

  private command(message: CommandMessage): void {
    this.worker.postMessage(message);
  }

  private request<K extends RequestType>(type: K, args: RequestMap[K]['args']): Promise<RequestMap[K]['result']> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.worker.postMessage({ kind: 'request', id, type, args });
    });
  }

  private receive(message: FromWorker): void {
    if (message.kind === 'tick') {
      this.listeners.forEach((listener) => listener(message));
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (message.kind === 'reply') pending.resolve(message.result);
    else pending.reject(new Error(message.message));
  }
}

export async function startEngine(wasmUrl: string): Promise<{ engine: Engine; reason?: string }> {
  return WorkerEngine.start(wasmUrl);
}
