import type {
  BenchResult,
  CompileResult,
  EngineKind,
  TranslateResult,
  RunSpeed,
  SchematicView,
  TickEvent,
} from './types';

export interface RequestMap {
  init: { args: { wasmUrl: string }; result: { kind: EngineKind; reason?: string } };
  compile: { args: { source: string }; result: CompileResult };
  compileLang: { args: { lang: number; source: string; top: string }; result: CompileResult };
  translate: { args: { from: number; to: number; source: string }; result: TranslateResult };
  setInput: { args: { name: string; hexValue: string; width: number }; result: null };
  step: { args: { count: number }; result: null };
  reset: { args: Record<string, never>; result: null };
  view: { args: { path: string }; result: SchematicView | null };
  bench: { args: { cycles: number }; result: BenchResult };
  setGateDelay: { args: { on: boolean }; result: null };
}

export type RequestType = keyof RequestMap;

export type RequestMessage = {
  [K in RequestType]: { kind: 'request'; id: number; type: K; args: RequestMap[K]['args'] };
}[RequestType];

export type CommandMessage =
  | { kind: 'run'; speed: RunSpeed }
  | { kind: 'pause' }
  | { kind: 'watch'; path: string };

export type ToWorker = RequestMessage | CommandMessage;

export type FromWorker =
  | { kind: 'reply'; id: number; result: unknown }
  | { kind: 'failure'; id: number; message: string }
  | ({ kind: 'tick' } & TickEvent);
