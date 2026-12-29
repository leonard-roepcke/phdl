export type WireValueMode = 'auto' | 'on' | 'off';

export interface WireValues {
  mode: WireValueMode;
  limit: number;
}

export const DEFAULT_WIRE_VALUES: WireValues = { mode: 'auto', limit: 100 };

const MODES: readonly WireValueMode[] = ['auto', 'on', 'off'];
const MAX_LIMIT = 99999;

export function showsWireValues({ mode, limit }: WireValues, wireCount: number): boolean {
  return mode === 'auto' ? wireCount <= limit : mode === 'on';
}

export function parseWireValues(stored: unknown): WireValues {
  const { mode, limit } = (stored ?? {}) as { mode?: unknown; limit?: unknown };
  return {
    mode: MODES.find((known) => known === mode) ?? DEFAULT_WIRE_VALUES.mode,
    limit: typeof limit === 'number' && Number.isFinite(limit) && limit >= 0 ? Math.min(MAX_LIMIT, Math.round(limit)) : DEFAULT_WIRE_VALUES.limit,
  };
}
