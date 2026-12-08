/// <reference lib="webworker" />
import type { CompileResult, EngineCore, HistoryChunk, RunSpeed } from './types';
import type { FromWorker, RequestMessage, ToWorker } from './protocol';
import { MockEngine } from './mock-core';
import { loadWasmCore, looksLikeWasm } from './wasm-core';

const FRAME_MS = 16;
const MAX_BUSY_MS = 12;
const HISTORY_INTERVAL_MAX_MS = 120;
const HZ_WINDOW_MS = 1000;

interface Runner {
  running: boolean;
  speed: RunSpeed;
  batch: number;
  owed: number;
  lastFrame: number;
  lastHistory: number;
  timer: ReturnType<typeof setTimeout> | null;
}

interface Meter {
  points: { time: number; cycle: number }[];
}

const scope = self as unknown as DedicatedWorkerGlobalScope;
let core: EngineCore = new MockEngine();
let watchPath = '';
let historyCursor = 0;
let compiled = false;
const runner: Runner = { running: false, speed: 10, batch: 64, owed: 0, lastFrame: 0, lastHistory: 0, timer: null };
const meter: Meter = { points: [] };

function post(message: FromWorker): void {
  scope.postMessage(message);
}

async function initCore(wasmUrl: string): Promise<{ kind: EngineCore['kind']; reason?: string }> {
  try {
    const response = await fetch(wasmUrl, { cache: 'no-cache' });
    if (!response.ok) return { kind: 'mock', reason: `wasm not found (${response.status})` };
    const bytes = await response.arrayBuffer();
    if (!looksLikeWasm(bytes)) return { kind: 'mock', reason: 'wasm file missing' };
    core = await loadWasmCore(bytes);
    return { kind: 'wasm' };
  } catch (error) {
    return { kind: 'mock', reason: String(error) };
  }
}

function measuredHz(now: number, cycle: number): number {
  meter.points.push({ time: now, cycle });
  while (meter.points.length > 2 && now - meter.points[0].time > HZ_WINDOW_MS) meter.points.shift();
  const first = meter.points[0];
  const elapsed = now - first.time;
  if (!runner.running || elapsed < 50) return 0;
  return ((cycle - first.cycle) * 1000) / elapsed;
}

function takeHistory(): HistoryChunk | null {
  const chunk = core.history(historyCursor);
  historyCursor = chunk.to;
  return chunk.samples.length > 0 ? chunk : null;
}

function emitTick(includeHistory: boolean): void {
  if (!compiled) return;
  const state = core.state();
  const hz = measuredHz(performance.now(), state.cycle);
  const view = core.view(watchPath);
  const history = includeHistory ? takeHistory() : null;
  post({ kind: 'tick', state, view, history, hz, running: runner.running });
}

function cyclesForFrame(now: number): number {
  const elapsed = Math.min(250, now - runner.lastFrame);
  runner.lastFrame = now;
  if (runner.speed === 'max') return runner.batch;
  runner.owed += (runner.speed * elapsed) / 1000;
  const due = Math.floor(runner.owed);
  runner.owed -= due;
  if (due > runner.batch) runner.owed = 0;
  return Math.min(due, runner.batch);
}

function adaptBatch(busyMs: number, count: number): void {
  if (count < runner.batch) return;
  const ratio = MAX_BUSY_MS / Math.max(0.5, busyMs);
  const next = Math.round(runner.batch * Math.min(4, Math.max(0.25, ratio)));
  runner.batch = Math.max(1, Math.min(50_000_000, next));
}

function runFrame(): void {
  runner.timer = null;
  if (!runner.running) return;
  const start = performance.now();
  const count = cyclesForFrame(start);
  const stable = count > 0 ? core.cycle(count) : true;
  adaptBatch(performance.now() - start, count);
  if (!stable) runner.running = false;
  const historyDue = runner.speed !== 'max' || start - runner.lastHistory > HISTORY_INTERVAL_MAX_MS || !runner.running;
  if (historyDue) runner.lastHistory = start;
  if (count > 0 || !runner.running) emitTick(historyDue);
  scheduleFrame();
}

function scheduleFrame(): void {
  if (!runner.running || runner.timer !== null) return;
  runner.timer = setTimeout(runFrame, runner.speed === 'max' ? 0 : FRAME_MS);
}

function startRun(speed: RunSpeed): void {
  runner.speed = speed;
  runner.owed = runner.running ? runner.owed : 1;
  runner.lastFrame = performance.now();
  if (!runner.running) meter.points = [];
  runner.running = compiled;
  scheduleFrame();
}

function stopRun(): void {
  runner.running = false;
  if (runner.timer !== null) clearTimeout(runner.timer);
  runner.timer = null;
  emitTick(true);
}

function benchmark(cycles: number): { cycles: number; gate_evals: number; ms: number } {
  const start = performance.now();
  const result = core.bench(cycles);
  return { ...result, ms: performance.now() - start };
}

function compileWith(run: () => CompileResult): CompileResult {
  stopRun();
  const result = run();
  compiled = compiled || result.ok;
  historyCursor = 0;
  return result;
}

async function handleRequest(message: RequestMessage): Promise<unknown> {
  switch (message.type) {
    case 'init':
      return initCore(message.args.wasmUrl);
    case 'compile':
      return compileWith(() => core.compile(message.args.source));
    case 'compileLang':
      return compileWith(() => core.compileLang(message.args.lang, message.args.source, message.args.top));
    case 'translate':
      return core.translate(message.args.from, message.args.to, message.args.source);
    case 'setInput':
      core.setInput(message.args.name, message.args.hexValue, message.args.width);
      return null;
    case 'step':
      core.cycle(message.args.count);
      return null;
    case 'reset':
      core.reset();
      historyCursor = 0;
      return null;
    case 'view':
      return compiled ? core.view(message.args.path) : null;
    case 'bench':
      return benchmark(message.args.cycles);
    case 'setGateDelay':
      core.setGateDelay(message.args.on);
      return null;
  }
}

const MUTATING = new Set(['compile', 'compileLang', 'setInput', 'step', 'reset', 'bench', 'setGateDelay']);

async function onRequest(message: RequestMessage): Promise<void> {
  try {
    const result = await handleRequest(message);
    post({ kind: 'reply', id: message.id, result });
    if (MUTATING.has(message.type) && !runner.running) emitTick(true);
  } catch (error) {
    post({ kind: 'failure', id: message.id, message: error instanceof Error ? error.message : String(error) });
  }
}

scope.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (message.kind === 'request') {
    void onRequest(message);
    return;
  }
  if (message.kind === 'run') startRun(message.speed);
  if (message.kind === 'pause') stopRun();
  if (message.kind === 'watch') {
    watchPath = message.path;
    if (!runner.running) emitTick(false);
  }
};
