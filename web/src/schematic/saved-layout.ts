import type { Offset } from './arrange.ts';

export type LayoutData = Record<string, Record<string, [number, number]>>;

const LEGACY_LINE = /^#@layout\s+(\S+)\s+(\{.*\})\s*$/;

function isPoint(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && value.every((item) => typeof item === 'number');
}

function positionsOf(value: unknown): Record<string, [number, number]> {
  if (typeof value !== 'object' || value === null) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, [number, number]] => isPoint(entry[1])));
}

export function parseLayout(text: string): LayoutData {
  try {
    const data: unknown = JSON.parse(text);
    if (typeof data !== 'object' || data === null) return {};
    return Object.fromEntries(Object.entries(data).map(([chip, value]) => [chip, positionsOf(value)]));
  } catch {
    return {};
  }
}

export function formatLayout(data: LayoutData): string {
  const entries = Object.entries(data).filter(([, positions]) => Object.keys(positions).length > 0);
  if (entries.length === 0) return '';
  return `{\n${entries.map(([chip, positions]) => `  ${JSON.stringify(chip)}: ${JSON.stringify(positions)}`).join(',\n')}\n}\n`;
}

export function readLayout(text: string, chip: string): Map<string, Offset> | null {
  const positions = parseLayout(text)[chip];
  if (!positions) return null;
  return new Map(Object.entries(positions).map(([identity, [x, y]]) => [identity, { x, y }]));
}

export function writeLayout(text: string, chip: string, positions: Map<string, Offset> | null): string {
  const data = parseLayout(text);
  delete data[chip];
  if (positions) data[chip] = Object.fromEntries([...positions].map(([identity, offset]) => [identity, [Math.round(offset.x), Math.round(offset.y)]]));
  return formatLayout(data);
}

export function extractLegacyLayout(source: string): { source: string; layout: string } {
  const lines = source.split('\n');
  const data: LayoutData = {};
  for (const line of lines) {
    const match = LEGACY_LINE.exec(line);
    if (match) data[match[1]] = parseLayout(`{"chip":${match[2]}}`).chip ?? {};
  }
  if (!lines.some((line) => line.startsWith('#@layout'))) return { source, layout: '' };
  const code = lines.filter((line) => !line.startsWith('#@layout')).join('\n').trimEnd();
  return { source: `${code}\n`, layout: formatLayout(data) };
}
