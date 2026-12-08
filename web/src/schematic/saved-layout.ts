import type { Offset } from './arrange.ts';

export const LAYOUT_TAG = '#@layout';

const LINE = /^#@layout\s+(\S+)\s+(\{.*\})\s*$/;

function parsePositions(json: string): Map<string, Offset> | null {
  try {
    const data = JSON.parse(json) as Record<string, unknown>;
    const positions = new Map<string, Offset>();
    for (const [identity, value] of Object.entries(data)) {
      if (!Array.isArray(value) || value.length !== 2 || !value.every((item) => typeof item === 'number')) continue;
      positions.set(identity, { x: value[0], y: value[1] });
    }
    return positions;
  } catch {
    return null;
  }
}

export function isLayoutLine(line: string): boolean {
  return line.startsWith(LAYOUT_TAG);
}

export function withoutLayout(source: string): string {
  return source
    .split('\n')
    .filter((line) => !isLayoutLine(line))
    .join('\n')
    .trimEnd();
}

export function readLayout(source: string, chip: string): Map<string, Offset> | null {
  for (const line of source.split('\n')) {
    const match = LINE.exec(line);
    if (match && match[1] === chip) return parsePositions(match[2]);
  }
  return null;
}

function layoutLine(chip: string, positions: Map<string, Offset>): string {
  const data = Object.fromEntries([...positions].map(([identity, offset]) => [identity, [Math.round(offset.x), Math.round(offset.y)]]));
  return `${LAYOUT_TAG} ${chip} ${JSON.stringify(data)}`;
}

export function writeLayout(source: string, chip: string, positions: Map<string, Offset> | null): string {
  const lines = source.split('\n');
  const code = lines.filter((line) => !isLayoutLine(line));
  const others = lines.filter((line) => isLayoutLine(line) && LINE.exec(line)?.[1] !== chip);
  const layouts = positions ? [...others, layoutLine(chip, positions)] : others;
  const body = code.join('\n').trimEnd();
  return layouts.length > 0 ? `${body}\n\n${layouts.join('\n')}\n` : `${body}\n`;
}
