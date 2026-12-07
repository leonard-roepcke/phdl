import type { RunSpeed } from '../engine/types';

export const SPEED_STEPS: RunSpeed[] = [1, 2, 5, 10, 30, 100, 1_000, 10_000, 100_000, 1_000_000, 'max'];

export const DEFAULT_SPEED_INDEX = 3;

export function speedLabel(speed: RunSpeed): string {
  if (speed === 'max') return 'Max';
  return formatHz(speed);
}

export function formatHz(hz: number): string {
  if (hz >= 1e9) return `${(hz / 1e9).toFixed(2)} GHz`;
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(hz >= 1e7 ? 1 : 2)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(hz >= 1e4 ? 1 : 2)} kHz`;
  if (hz >= 10) return `${Math.round(hz)} Hz`;
  return `${hz.toFixed(1)} Hz`;
}

export function formatCount(value: number): string {
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  return value.toLocaleString('en-US');
}
