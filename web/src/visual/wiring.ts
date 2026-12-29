import type { SchematicView } from '../engine/types';
import type { Layout } from '../schematic/layout';
import type { Offset } from '../schematic/arrange';
import type { ConnectTarget } from './edit';

export interface PortHit {
  node: string;
  port: string;
}

export function sourceExpr(view: SchematicView, node: string, port: string): string | null {
  if (node.startsWith('in:')) return node.slice(3);
  const found = view.nodes.find((candidate) => candidate.id === node);
  if (!found) return null;
  if (found.kind === 'chip') return found.outputs.length === 1 ? found.label ?? null : `${found.label}.${port}`;
  return found.name ?? null;
}

export function sourceWidth(view: SchematicView, node: string, port: string): number {
  if (node.startsWith('in:')) return view.ports.find((candidate) => candidate.dir === 'in' && candidate.name === node.slice(3))?.width ?? 1;
  return view.nodes.find((candidate) => candidate.id === node)?.outputs.find((output) => output.name === port)?.width ?? 1;
}

export function targetRef(view: SchematicView, node: string, port: string): ConnectTarget | null {
  if (node.startsWith('out:')) return { kind: 'output', name: node.slice(4) };
  const found = view.nodes.find((candidate) => candidate.id === node);
  const name = found?.kind === 'chip' ? found.label : found?.name;
  if (!found || !name) return null;
  return { kind: 'arg', name, index: Math.max(0, found.inputs.findIndex((input) => input.name === port)) };
}

export function nearestInput(layout: Layout, offsets: Map<string, Offset>, x: number, y: number, reach: number): PortHit | null {
  let best: PortHit | null = null;
  let bestDistance = reach;
  for (const node of layout.nodes) {
    const offset = offsets.get(node.id) ?? { x: 0, y: 0 };
    for (const port of node.inputs) {
      const distance = Math.hypot(port.cx + offset.x - x, port.cy + offset.y - y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { node: node.id, port: port.name };
      }
    }
  }
  return best;
}

export function nearestPort(layout: Layout, offsets: Map<string, Offset>, x: number, y: number, reach: number): (PortHit & { side: 'in' | 'out' }) | null {
  const ports = layout.nodes.flatMap((node) => {
    const offset = offsets.get(node.id) ?? { x: 0, y: 0 };
    const measured = (side: 'in' | 'out') => (side === 'in' ? node.inputs : node.outputs).map((port) => ({
      node: node.id,
      port: port.name,
      side,
      distance: Math.hypot(port.cx + offset.x - x, port.cy + offset.y - y),
    }));
    return [...measured('in'), ...measured('out')];
  });
  const [best] = ports.filter((port) => port.distance < reach).sort((left, right) => left.distance - right.distance);
  return best ? { node: best.node, port: best.port, side: best.side } : null;
}

export function outputPoint(layout: Layout, offsets: Map<string, Offset>, node: string, port: string): { x: number; y: number } | null {
  const placed = layout.nodes.find((candidate) => candidate.id === node);
  const found = placed?.outputs.find((candidate) => candidate.name === port);
  if (!placed || !found) return null;
  const offset = offsets.get(node) ?? { x: 0, y: 0 };
  return { x: found.cx + offset.x, y: found.cy + offset.y };
}
