import type { SchematicView, ViewNode } from '../engine/types';
import type { Offset } from './arrange';
import type { Layout, PlacedNode } from './layout';

export interface Placement {
  layout: Layout;
  offsets: Map<string, Offset>;
  identities: Map<string, string>;
}

function signature(node: ViewNode): string {
  if (node.kind === 'chip') return `chip:${node.label ?? node.path ?? node.chip}`;
  if (node.name) return `op:${node.kind}:${node.name}`;
  return `op:${node.kind}:${node.op ?? ''}:${node.label ?? ''}`;
}

export function nodeIdentities(view: SchematicView): Map<string, string> {
  const identities = new Map<string, string>();
  const seen = new Map<string, number>();
  for (const node of view.nodes) {
    const base = signature(node);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    identities.set(node.id, `${base}#${count}`);
  }
  for (const port of view.ports) identities.set(`${port.dir}:${port.name}`, `${port.dir}:${port.name}`);
  return identities;
}

function anchorOf(node: PlacedNode): Offset {
  if (node.role === 'input') return { x: node.left + node.width, y: node.top + node.height / 2 };
  if (node.role === 'output') return { x: node.left, y: node.top + node.height / 2 };
  return { x: node.left, y: node.top };
}

export function absolutePositions(previous: Placement): Map<string, Offset> {
  const positions = new Map<string, Offset>();
  for (const node of previous.layout.nodes) {
    const identity = previous.identities.get(node.id);
    if (!identity) continue;
    const offset = previous.offsets.get(node.id) ?? { x: 0, y: 0 };
    const anchor = anchorOf(node);
    positions.set(identity, { x: anchor.x + offset.x, y: anchor.y + offset.y });
  }
  return positions;
}

const GAP = 22;

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function rectOf(node: PlacedNode, offset: Offset): Rect {
  return { left: node.left + offset.x, top: node.top + offset.y, right: node.left + node.width + offset.x, bottom: node.top + node.height + offset.y };
}

function overlaps(rect: Rect, other: Rect): boolean {
  return rect.left < other.right + GAP && other.left < rect.right + GAP && rect.top < other.bottom + GAP && other.top < rect.bottom + GAP;
}

function freeOffset(node: PlacedNode, taken: Rect[], start: Offset = { x: 0, y: 0 }): Offset {
  const offset = { ...start };
  for (let attempt = 0; attempt < 200; attempt++) {
    const blocker = taken.find((rect) => overlaps(rectOf(node, offset), rect));
    if (!blocker) return offset;
    offset.y = blocker.bottom + GAP - node.top;
  }
  return offset;
}

export function offsetsFromPositions(positions: Map<string, Offset>, layout: Layout, identities: Map<string, string>, drop: Offset | null = null): Map<string, Offset> {
  const offsets = new Map<string, Offset>();
  const fresh: PlacedNode[] = [];
  for (const node of layout.nodes) {
    const position = positions.get(identities.get(node.id) ?? '');
    const anchor = anchorOf(node);
    if (position) offsets.set(node.id, { x: position.x - anchor.x, y: position.y - anchor.y });
    else fresh.push(node);
  }
  const isTerminal = (node: PlacedNode) => node.role === 'input' || node.role === 'output';
  const kept = layout.nodes.filter((node) => offsets.has(node.id));
  const taken = kept.filter((node) => !isTerminal(node)).map((node) => rectOf(node, offsets.get(node.id) ?? { x: 0, y: 0 }));
  const terminals = kept.filter(isTerminal).sort((first, second) => rectOf(first, offsets.get(first.id) ?? { x: 0, y: 0 }).top - rectOf(second, offsets.get(second.id) ?? { x: 0, y: 0 }).top);
  for (const node of terminals) {
    const offset = freeOffset(node, taken, offsets.get(node.id));
    offsets.set(node.id, offset);
    taken.push(rectOf(node, offset));
  }
  for (const node of fresh) {
    const offset = freeOffset(node, taken, drop ? { x: drop.x - node.left, y: drop.y - node.top } : undefined);
    offsets.set(node.id, offset);
    taken.push(rectOf(node, offset));
  }
  return offsets;
}
