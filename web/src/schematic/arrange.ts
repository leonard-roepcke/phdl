import { wirePath, type Layout, type PlacedNode, type PlacedWire } from './layout';

export interface Offset {
  x: number;
  y: number;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const ZERO: Offset = { x: 0, y: 0 };
const MARGIN = 40;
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

export function contentBox(layout: Layout, offsets: Map<string, Offset>): Box {
  const placed = layout.nodes.map((node) => {
    const offset = offsets.get(node.id) ?? ZERO;
    return { left: node.left + offset.x, top: node.top + offset.y, right: node.left + node.width + offset.x, bottom: node.top + node.height + offset.y };
  });
  const left = Math.min(0, ...placed.map((node) => node.left - MARGIN));
  const top = Math.min(0, ...placed.map((node) => node.top - MARGIN));
  const right = Math.max(layout.width, ...placed.map((node) => node.right + MARGIN));
  const bottom = Math.max(layout.height, ...placed.map((node) => node.bottom + MARGIN));
  return { left, top, width: right - left, height: bottom - top };
}
