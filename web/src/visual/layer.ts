import type { SchematicView } from '../engine/types';
import type { Layout, PlacedWire } from '../schematic/layout';
import type { Offset } from '../schematic/arrange';
import type { DragMove } from '../schematic/viewport';
import { svg } from '../util/dom';
import type { ConnectTarget } from './edit';
import type { RemoveTarget } from './remove';
import { nearestInput, nearestPort, outputPoint, sourceExpr, sourceWidth, targetRef, type PortHit } from './wiring';

export interface LayerContext {
  view: SchematicView | null;
  layout: Layout | null;
  offsets: Map<string, Offset>;
  scale: number;
}

export interface LayerCallbacks {
  onConnect(from: string | null, target: ConnectTarget | null, chip: string, width: number): void;
  onMove(from: ConnectTarget | null, to: ConnectTarget | null, chip: string, width: number): void;
  onDelete(target: RemoveTarget | null, chip: string): void;
  onSelect(): void;
}

const EFFECT_MS = 900;
const TOUCH_REACH_PX = 26;
const TOUCH_REACH_MAX = 18;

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

  get selection(): string | null {
    return this.selected;
  }

  select(target: Element | null): void {
    const id = target?.closest<SVGGElement>('.node')?.dataset.id ?? null;
    this.world.querySelectorAll('.is-selected').forEach((element) => element.classList.remove('is-selected'));
    this.selected = id;
    if (id) this.nodeElement(id)?.classList.add('is-selected');
    this.callbacks.onSelect();
  }

  deleteSelected(): void {
    const { view } = this.context();
    if (!this.selected || !view) return;
    const target = removeTarget(view, this.selected);
    this.select(null);
    this.callbacks.onDelete(target, view.chip);
  }

  grabNearPort(point: { x: number; y: number }): DragMove | null {
    const { layout, offsets, scale } = this.context();
    const hit = layout ? nearestPort(layout, offsets, point.x, point.y, Math.min(TOUCH_REACH_MAX, TOUCH_REACH_PX / scale)) : null;
    if (!hit) return null;
    return hit.side === 'out' ? this.drawWire(hit.node, hit.port) : this.grabInput(hit.node, hit.port);
  }

  drawWire(node: string, port: string): DragMove | null {
    const { layout, offsets } = this.context();
    const start = layout ? outputPoint(layout, offsets, node, port) : null;
    if (!start) return null;
    return this.dragDraft(start, start, (hit, draft, end) => {
      const { view } = this.context();
      if (!hit || !view) {
        draft.remove();
        return;
      }
      this.celebrate(draft, end);
      this.callbacks.onConnect(sourceExpr(view, node, port), targetRef(view, hit.node, hit.port), view.chip, sourceWidth(view, node, port));
    });
  }

  grabWire(index: number, point: { x: number; y: number }): DragMove | null {
    const wire = this.context().layout?.wires.find((candidate) => candidate.index === index);
    if (!wire) return null;
    const start = this.shifted(wire.start, wire.from);
    const end = this.shifted(wire.end, wire.to);
    if (Math.hypot(point.x - end.x, point.y - end.y) > Math.hypot(point.x - start.x, point.y - start.y)) return null;
    return this.moveWire(wire, start, point);
  }

  grabInput(node: string, port: string): DragMove | null {
    const wire = this.context().layout?.wires.find((candidate) => candidate.to === node && candidate.toPort === port);
    return wire ? this.moveWire(wire, this.shifted(wire.start, wire.from), this.shifted(wire.end, wire.to)) : null;
  }

  private moveWire(wire: PlacedWire, start: { x: number; y: number }, grip: { x: number; y: number }): DragMove | null {
    const { view } = this.context();
    if (!view) return null;
    const originals = [...this.world.querySelectorAll(`.wire[data-index="${wire.index}"]`)];
    originals.forEach((original) => original.classList.add('is-detached'));
    const from = targetRef(view, wire.to, wire.toPort);
    const reattach = () => originals.forEach((original) => original.classList.remove('is-detached'));
    return this.dragDraft(start, grip, (hit, draft, end) => {
      reattach();
      if (hit && hit.node === wire.to && hit.port === wire.toPort) {
        draft.remove();
        return;
      }
      const to = hit ? targetRef(view, hit.node, hit.port) : null;
      if (hit && !to) {
        draft.remove();
        this.callbacks.onConnect(wire.from, null, view.chip, wire.width);
        return;
      }
      if (hit) this.celebrate(draft, end);
      else this.discard(draft);
      this.callbacks.onMove(from, to, view.chip, wire.width);
    }, reattach);
  }

  private dragDraft(start: { x: number; y: number }, grip: { x: number; y: number }, finish: (hit: PortHit | null, draft: SVGPathElement, end: { x: number; y: number }) => void, abandon: () => void = () => undefined): DragMove | null {
    const { layout, offsets } = this.context();
    if (!layout) return null;
    const draft = svg('path', { class: 'wire-draft' });
    this.effects.append(draft);
    let end = start;
    let hit: PortHit | null = null;
    return {
      move: (dx, dy) => {
        const pointer = { x: grip.x + dx, y: grip.y + dy };
        hit = this.highlight(layout, offsets, pointer.x, pointer.y);
        end = (hit && this.portPoint(layout, offsets, hit)) ?? pointer;
        const bend = Math.max(30, Math.abs(end.x - start.x) / 2);
        draft.setAttribute('d', `M${start.x},${start.y} C${start.x + bend},${start.y} ${end.x - bend},${end.y} ${end.x},${end.y}`);
      },
      end: () => {
        this.clearHighlight();
        finish(hit, draft, end);
      },
      cancel: () => {
        this.clearHighlight();
        draft.remove();
        abandon();
      },
    };
  }

  private celebrate(draft: SVGPathElement, end: { x: number; y: number }): void {
    draft.classList.add('is-connected');
    const ring = svg('circle', { class: 'connect-ring', cx: end.x, cy: end.y, r: 4 });
    this.effects.append(ring);
    setTimeout(() => {
      draft.remove();
      ring.remove();
    }, EFFECT_MS);
  }

  private discard(draft: SVGPathElement): void {
    draft.classList.add('is-removed');
    setTimeout(() => draft.remove(), EFFECT_MS);
  }

  private shifted(point: { cx: number; cy: number }, id: string): { x: number; y: number } {
    const offset = this.context().offsets.get(id) ?? { x: 0, y: 0 };
    return { x: point.cx + offset.x, y: point.cy + offset.y };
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
