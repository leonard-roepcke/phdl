import { wirePath, type PlacedNode, type PlacedWire } from './layout';

export interface Offset {
  x: number;
  y: number;
}

const ZERO: Offset = { x: 0, y: 0 };
const SNAP = 11;

export function snapped(offset: Offset): Offset {
  return { x: Math.round(offset.x / SNAP) * SNAP, y: Math.round(offset.y / SNAP) * SNAP };
}

function shifted(point: { cx: number; cy: number }, offset: Offset): { cx: number; cy: number } {
  return { cx: point.cx + offset.x, cy: point.cy + offset.y };
}

function bottomOf(node: PlacedNode | undefined, offset: Offset): number {
  return node ? node.top + node.height + offset.y : -Infinity;
}

export function movedWirePath(wire: PlacedWire, nodes: Map<string, PlacedNode>, offsets: Map<string, Offset>): string {
  const fromOffset = offsets.get(wire.from) ?? ZERO;
  const toOffset = offsets.get(wire.to) ?? ZERO;
  const floor = Math.max(wire.floor, bottomOf(nodes.get(wire.from), fromOffset) + 28, bottomOf(nodes.get(wire.to), toOffset) + 28);
  return wirePath(shifted(wire.start, fromOffset), shifted(wire.end, toOffset), floor);
}
