import type { HistoryChunk, HistorySample } from '../engine/types';

export const HISTORY_LIMIT = 10_000;

export interface WaveStore {
  signals: string[];
  widths: number[];
  base: number;
  samples: HistorySample[];
}

export function emptyStore(): WaveStore {
  return { signals: [], widths: [], base: 0, samples: [] };
}

function sameSignals(store: WaveStore, chunk: HistoryChunk): boolean {
  return store.signals.length === chunk.signals.length && store.signals.every((name, i) => name === chunk.signals[i]);
}

export function appendChunk(store: WaveStore, chunk: HistoryChunk): WaveStore {
  const end = store.base + store.samples.length;
  const restart = !sameSignals(store, chunk) || chunk.from > end || chunk.from < store.base;
  const kept = restart ? [] : store.samples.slice(0, chunk.from - store.base);
  const base = restart ? chunk.from : store.base;
  const merged = [...kept, ...chunk.samples];
  const overflow = Math.max(0, merged.length - HISTORY_LIMIT);
  return {
    signals: chunk.signals,
    widths: chunk.widths,
    base: base + overflow,
    samples: overflow > 0 ? merged.slice(overflow) : merged,
  };
}
