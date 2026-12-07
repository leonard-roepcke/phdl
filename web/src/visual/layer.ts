import type { SchematicView } from '../engine/types';
import type { Layout } from '../schematic/layout';
import type { Offset } from '../schematic/arrange';
import type { DragMove } from '../schematic/viewport';
import { svg } from '../util/dom';
import type { ConnectTarget } from './edit';
import type { RemoveTarget } from './remove';
import { nearestInput, outputPoint, sourceExpr, targetRef, type PortHit } from './wiring';

export interface LayerContext {
  view: SchematicView | null;
  layout: Layout | null;
  offsets: Map<string, Offset>;
  scale: number;
}

export interface LayerCallbacks {
  onConnect(from: string | null, target: ConnectTarget | null, chip: string): void;
  onDelete(target: RemoveTarget | null, chip: string): void;
  onSelect(selected: boolean): void;
}

const EFFECT_MS = 900;

function removeTarget(view: SchematicView, id: string): RemoveTarget | null {
  if (id.startsWith('in:')) return { kind: 'input', name: id.slice(3) };
  if (id.startsWith('out:')) return { kind: 'output', name: id.slice(4) };
  const node = view.nodes.find((candidate) => candidate.id === id);
  const name = node?.kind === 'chip' ? node.label : node?.name;
  return name ? { kind: 'part', name } : null;
}

export class VisualLayer {
  readonly effects: SVGGElement = svg('g', { class: 'visual-effects' });
  private selected: string | null = null;

  constructor(
    private readonly world: SVGGElement,
    private readonly context: () => LayerContext,
    private readonly callbacks: LayerCallbacks,
  ) {}

  get hasSelection(): boolean {
    return this.selected !== null;
  }

  select(target: Element | null): void {
    const id = target?.closest<SVGGElement>('.node')?.dataset.id ?? null;
    this.world.querySelectorAll('.is-selected').forEach((element) => element.classList.remove('is-selected'));
    this.selected = id;
    if (id) this.nodeElement(id)?.classList.add('is-selected');
    this.callbacks.onSelect(id !== null);
  }

  deleteSelected(): void {
    const { view } = this.context();
    if (!this.selected || !view) return;
    const target = removeTarget(view, this.selected);
    this.select(null);
    this.callbacks.onDelete(target, view.chip);
  }

  drawWire(node: string, port: string): DragMove | null {
    const { layout, offsets } = this.context();
    const start = layout ? outputPoint(layout, offsets, node, port) : null;
    if (!layout || !start) return null;
    const draft = svg('path', { class: 'wire-draft' });
    this.effects.append(draft);
    let end = start;
    let hit: PortHit | null = null;
    return {
      move: (dx, dy) => {
        hit = this.highlight(layout, offsets, start.x + dx, start.y + dy);
        end = (hit && this.portPoint(layout, offsets, hit)) ?? { x: start.x + dx, y: start.y + dy };
        const bend = Math.max(30, Math.abs(end.x - start.x) / 2);
        draft.setAttribute('d', `M${start.x},${start.y} C${start.x + bend},${start.y} ${end.x - bend},${end.y} ${end.x},${end.y}`);
      },
      end: () => this.finishWire(draft, node, port, hit, end),
    };
  }

  private finishWire(draft: SVGPathElement, node: string, port: string, hit: PortHit | null, end: { x: number; y: number }): void {
    this.clearHighlight();
    const { view } = this.context();
    if (!hit || !view) {
      draft.remove();
      return;
    }
    draft.classList.add('is-connected');
    const ring = svg('circle', { class: 'connect-ring', cx: end.x, cy: end.y, r: 4 });
    this.effects.append(ring);
    setTimeout(() => {
      draft.remove();
      ring.remove();
    }, EFFECT_MS);
    this.callbacks.onConnect(sourceExpr(view, node, port), targetRef(view, hit.node, hit.port), view.chip);
  }

  private highlight(layout: Layout, offsets: Map<string, Offset>, x: number, y: number): PortHit | null {
    const hit = nearestInput(layout, offsets, x, y, 22 / this.context().scale);
    this.clearHighlight();
    if (!hit) return null;
    const element = this.nodeElement(hit.node);
    element?.classList.add('is-drop-target');
    element?.querySelector(`.port-in[data-port="${CSS.escape(hit.port)}"]`)?.classList.add('is-target');
    return hit;
  }

  private clearHighlight(): void {
    this.world.querySelectorAll('.is-target, .is-drop-target').forEach((element) => element.classList.remove('is-target', 'is-drop-target'));
  }

  private portPoint(layout: Layout, offsets: Map<string, Offset>, hit: PortHit): { x: number; y: number } | null {
    const node = layout.nodes.find((candidate) => candidate.id === hit.node);
    const port = node?.inputs.find((candidate) => candidate.name === hit.port);
    if (!node || !port) return null;
    const offset = offsets.get(node.id) ?? { x: 0, y: 0 };
    return { x: port.cx + offset.x, y: port.cy + offset.y };
  }

  private nodeElement(id: string): Element | null {
    return this.world.querySelector(`.node[data-id="${CSS.escape(id)}"]`);
  }
}
