import type { SchematicView } from '../engine/types';
import { clear, el, icon, svg } from '../util/dom';
import { formatHex, isHigh, parseHex } from '../util/hex';
import { ICONS } from '../ui/icons';
import { layoutView, type Layout } from './layout';
import { renderDefs, renderLayout, type TerminalElements, type WireElements } from './render';
import { fitTransform, PanZoom, type Transform } from './viewport';

interface Rendered {
  key: string;
  layout: Layout;
  wires: Map<number, WireElements>;
  terminals: Map<string, TerminalElements>;
  links: Map<string, { wires: number[]; nodes: string[] }>;
}

export interface SchematicCallbacks {
  onNavigate(path: string): void;
}

function structureKey(view: SchematicView): string {
  const nodes = view.nodes.map((node) => `${node.id}:${node.kind}:${node.inputs.length}/${node.outputs.length}`).join(',');
  const edges = view.edges.map((edge) => `${edge.from.node}.${edge.from.port}>${edge.to.node}.${edge.to.port}`).join(',');
  const ports = view.ports.map((port) => `${port.dir}${port.name}${port.width}`).join(',');
  return `${view.path}|${view.chip}|${ports}|${nodes}|${edges}`;
}

function endpointId(end: { node: string; port: string }): string {
  return end.node === 'in' || end.node === 'out' ? `${end.node}:${end.port}` : end.node;
}

function linksOf(view: SchematicView): Map<string, { wires: number[]; nodes: string[] }> {
  const links = new Map<string, { wires: number[]; nodes: string[] }>();
  const add = (id: string, wire: number, other: string) => {
    const entry = links.get(id) ?? { wires: [], nodes: [] };
    links.set(id, { wires: [...entry.wires, wire], nodes: [...entry.nodes, other] });
  };
  view.edges.forEach((edge, index) => {
    const from = endpointId(edge.from);
    const to = endpointId(edge.to);
    add(from, index, to);
    add(to, index, from);
  });
  return links;
}

function labelWidth(text: string): number {
  return text.length * 6.2 + 11;
}

export class SchematicPanel {
  readonly root: HTMLElement;
  private readonly surface: HTMLElement;
  private readonly stage: SVGSVGElement;
  private readonly world: SVGGElement;
  private readonly crumbs: HTMLElement;
  private readonly zoomLabel: HTMLElement;
  private readonly overlay: HTMLElement;
  private readonly banner: HTMLElement;
  private readonly panZoom: PanZoom;
  private rendered: Rendered | null = null;
  private path = '';
  private topName = 'top';

  constructor(private readonly callbacks: SchematicCallbacks) {
    this.world = svg('g', { class: 'world' });
    this.stage = svg('svg', { class: 'schematic-svg' }, [renderDefs(), this.world]);
    this.crumbs = el('nav', { class: 'crumbs', attrs: { 'aria-label': 'Hierarchy' } });
    this.zoomLabel = el('span', { class: 'zoom-label', text: '100%' });
    this.overlay = el('div', { class: 'schematic-empty' });
    this.banner = el('div', { class: 'schematic-banner' });
    this.surface = el('div', { class: 'schematic-surface' }, [this.stage]);
    this.root = el('section', { class: 'panel schematic' }, [
      this.surface,
      el('div', { class: 'schematic-top' }, [this.crumbs, this.legend()]),
      this.controls(),
      this.overlay,
      this.banner,
    ]);
    this.panZoom = new PanZoom(this.surface, (transform, animate) => this.applyTransform(transform, animate));
    this.surface.addEventListener('dblclick', (event) => this.onDoubleClick(event));
    this.world.addEventListener('pointerover', (event) => this.focusNode(event.target));
    this.world.addEventListener('pointerleave', () => this.focusNode(null));
    new ResizeObserver(() => this.refitIfUntouched()).observe(this.surface);
    this.showEmpty('Compile a design to see its schematic', 'The top chip is the last chip in the file, or the one named in a “# top: Name” comment.');
    this.renderCrumbs();
  }

  get currentPath(): string {
    return this.path;
  }

  setTopName(name: string): void {
    this.topName = name;
    this.renderCrumbs();
  }

  navigate(path: string): void {
    if (path === this.path) return;
    this.path = path;
    this.renderCrumbs();
    this.callbacks.onNavigate(path);
  }

  setView(view: SchematicView | null): void {
    if (!view) {
      this.showEmpty('Nothing to show here', 'This hierarchy node has no schematic. Use the breadcrumb to go back.');
      return;
    }
    this.overlay.classList.remove('is-visible');
    const key = structureKey(view);
    if (this.rendered?.key !== key) this.rebuild(view, key);
    this.updateValues(view);
  }

  setStale(message: string | null): void {
    this.banner.textContent = message ?? '';
    this.banner.classList.toggle('is-visible', message !== null);
    this.root.classList.toggle('is-stale', message !== null);
  }

  fit(animate = true): void {
    if (!this.rendered) return;
    const box = this.surface.getBoundingClientRect();
    if (box.width < 10 || box.height < 10) return;
    this.panZoom.set(fitTransform(this.rendered.layout.width, this.rendered.layout.height, box.width, box.height), animate);
    this.surface.dataset.fitted = 'true';
  }

  private showEmpty(title: string, detail: string): void {
    clear(this.overlay);
    this.overlay.append(
      el('div', { class: 'empty-glyph' }, [icon(ICONS.chip)]),
      el('div', { class: 'empty-title', text: title }),
      el('div', { class: 'empty-detail', text: detail }),
    );
    this.overlay.classList.add('is-visible');
  }

  private rebuild(view: SchematicView, key: string): void {
    const layout = layoutView(view);
    const output = renderLayout(layout, (index) => view.edges[index]?.label);
    clear(this.world);
    this.world.append(output.wires, output.nodes);
    this.world.classList.remove('enter');
    void this.world.getBoundingClientRect();
    this.world.classList.add('enter');
    this.rendered = { key, layout, wires: output.wireElements, terminals: output.terminals, links: linksOf(view) };
    this.fit(false);
  }

  private updateValues(view: SchematicView): void {
    if (!this.rendered) return;
    view.edges.forEach((edge, index) => {
      const elements = this.rendered?.wires.get(index);
      if (!elements) return;
      const high = isHigh(edge.value);
      elements.group.classList.toggle('is-high', high);
      if (!elements.label || !elements.labelBox) return;
      const text = formatHex(parseHex(edge.value), edge.width);
      if (elements.label.textContent === text) return;
      elements.label.textContent = text;
      elements.labelBox.setAttribute('width', String(labelWidth(text)));
    });
    for (const port of view.ports) this.updateTerminal(`${port.dir}:${port.name}`, port.value, port.width);
  }

  private updateTerminal(id: string, value: string | undefined, width: number): void {
    const terminal = this.rendered?.terminals.get(id);
    if (!terminal?.valueText) return;
    const high = isHigh(value);
    terminal.group.classList.toggle('is-high', high);
    terminal.valueText.textContent = width === 1 ? (high ? '1' : '0') : formatHex(parseHex(value), width).replace(/^0x/, '');
  }

  private applyTransform(transform: Transform, animate: boolean): void {
    this.world.classList.toggle('animating', animate);
    this.world.style.transform = `translate(${transform.tx}px, ${transform.ty}px) scale(${transform.scale})`;
    const grid = 22 * transform.scale;
    this.surface.style.backgroundSize = `${grid}px ${grid}px`;
    this.surface.style.backgroundPosition = `${transform.tx}px ${transform.ty}px`;
    this.zoomLabel.textContent = `${Math.round(transform.scale * 100)}%`;
    if (!animate) this.surface.dataset.fitted = 'false';
  }

  private refitIfUntouched(): void {
    if (this.surface.dataset.fitted !== 'false') this.fit(false);
  }

  private focusNode(target: EventTarget | null): void {
    const node = target instanceof Element ? target.closest<SVGGElement>('.node') : null;
    const id = node?.dataset.id;
    const link = id ? this.rendered?.links.get(id) : undefined;
    this.world.querySelectorAll('.is-focus').forEach((element) => element.classList.remove('is-focus'));
    this.world.classList.toggle('has-focus', link !== undefined);
    if (!link || !id) return;
    link.wires.forEach((index) => this.rendered?.wires.get(index)?.group.classList.add('is-focus'));
    [id, ...link.nodes].forEach((nodeId) => this.world.querySelector(`.node[data-id="${CSS.escape(nodeId)}"]`)?.classList.add('is-focus'));
  }

  private onDoubleClick(event: MouseEvent): void {
    const chip = (event.target as Element).closest<SVGGElement>('.node-chip');
    const path = chip?.dataset.path;
    if (path) {
      this.navigate(path);
      return;
    }
    this.fit();
  }

  private renderCrumbs(): void {
    const parts = this.path === '' ? [] : this.path.split('/');
    const items: Node[] = [this.crumb(this.topName, '', parts.length === 0, true)];
    parts.forEach((part, i) => {
      items.push(icon(ICONS.chevronRight, 'crumb-sep'));
      items.push(this.crumb(part, parts.slice(0, i + 1).join('/'), i === parts.length - 1, false));
    });
    this.crumbs.replaceChildren(...items);
  }

  private crumb(label: string, path: string, current: boolean, root: boolean): HTMLElement {
    return el('button', {
      class: `crumb${current ? ' is-current' : ''}${root ? ' is-root' : ''}`,
      on: { click: () => this.navigate(path) },
    }, [root ? icon(ICONS.layers) : null, el('span', { text: label })]);
  }

  private legend(): HTMLElement {
    const item = (className: string, label: string) => el('span', { class: 'legend-item' }, [el('i', { class: className }), label]);
    return el('div', { class: 'legend' }, [item('lg-high', 'high'), item('lg-low', 'low'), item('lg-bus', 'bus')]);
  }

  private controls(): HTMLElement {
    const button = (markup: string, title: string, action: () => void) =>
      el('button', { class: 'icon-button', title, on: { click: action } }, [icon(markup)]);
    return el('div', { class: 'schematic-controls' }, [
      button(ICONS.minus, 'Zoom out', () => this.panZoom.zoomBy(1 / 1.25)),
      this.zoomLabel,
      button(ICONS.plus, 'Zoom in', () => this.panZoom.zoomBy(1.25)),
      el('span', { class: 'divider-v' }),
      button(ICONS.fit, 'Fit to view (F)', () => this.fit()),
    ]);
  }
}
