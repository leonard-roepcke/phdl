import type { PortInfo, SchematicView } from '../engine/types';
import { clear, el, icon, svg } from '../util/dom';
import { createInputPopover, type InputPopover } from './input-popover';
import { formatDecimal, formatHex, isHigh, parseHex } from '../util/hex';
import { ICONS } from '../ui/icons';
import { layoutView, type Layout, type PlacedNode, type PlacedWire } from './layout';
import { movedWirePath, snapped, type Offset } from './arrange';
import type { ConnectTarget, PortTarget } from '../visual/edit';
import { createNameField } from '../ui/name-field';
import { ALL_PARTS, createPalette, showWidth, type PaletteChip, type PaletteItem, type PaletteParts } from '../visual/palette';
import { VisualLayer } from '../visual/layer';
import type { RemoveTarget } from '../visual/remove';
import { renderLayout, type TerminalElements, type WireElements } from './render';
import { absolutePositions, nodeIdentities, offsetsFromPositions } from './stable';
import { fitTransform, type Transform } from './transform';
import { DEFAULT_WIRE_VALUES, showsWireValues, type WireValues } from './wire-values';
import { PanZoom, type DragMove } from './viewport';
import { boundsOf, keepVisible, wireBoxes, type Box } from './visible';

interface Rendered {
  key: string;
  layout: Layout;
  wires: Map<number, WireElements>;
  terminals: Map<string, TerminalElements>;
  nodes: Map<string, PlacedNode>;
  groups: Map<string, SVGGElement>;
  wiresByNode: Map<string, PlacedWire[]>;
  offsets: Map<string, Offset>;
  identities: Map<string, string>;
  scope: string;
}

export interface Guide {
  root: HTMLElement;
  dock: HTMLElement;
}

export interface SchematicCallbacks {
  onNavigate(path: string): void;
  onInput(name: string, hexValue: string, width: number): void;
  onPickChip(name: string): void;
  onOpenBlock(chip: string, path: string): void;
  onBack(): void;
  savedLayout(chip: string): Map<string, Offset> | null;
  onArrange(chip: string, positions: Map<string, Offset> | null): void;
  onVisualAdd(item: PaletteItem, chip: string): void;
  onVisualUndo(): void;
  onVisualWidth(port: PortTarget, width: number, chip: string): void;
  onNewChip(name: string): void;
  onVisualConnect(from: string | null, target: ConnectTarget | null, chip: string, width: number): void;
  onVisualDelete(target: RemoveTarget | null, chip: string): void;
  onVisualMove(from: ConnectTarget | null, to: ConnectTarget | null, chip: string, width: number): void;
}

const LARGE_TERMINAL_SCALE = 1.8;
const NEW_CHIP = '+new';
const FAR_SCALE = 0.35;
const FAR_WIRES = 100;
const FIT_MARGIN = 20;
const TOOLS_EDGE = 8;

function structureKey(view: SchematicView): string {
  const nodes = view.nodes.map((node) => `${node.id}:${node.kind}:${node.inputs.length}/${node.outputs.length}`).join(',');
  const edges = view.edges.map((edge) => `${edge.from.node}.${edge.from.port}>${edge.to.node}.${edge.to.port}`).join(',');
  const ports = view.ports.map((port) => `${port.dir}${port.name}${port.width}`).join(',');
  return `${view.path}|${view.chip}|${ports}|${nodes}|${edges}`;
}

function wiresByNode(layout: Layout): Map<string, PlacedWire[]> {
  const result = new Map<string, PlacedWire[]>();
  for (const wire of layout.wires) {
    for (const id of new Set([wire.from, wire.to])) result.set(id, [...(result.get(id) ?? []), wire]);
  }
  return result;
}

function nodeGroups(layer: SVGGElement): Map<string, SVGGElement> {
  const groups = new Map<string, SVGGElement>();
  layer.querySelectorAll<SVGGElement>(':scope > .node').forEach((group) => groups.set(group.dataset.id ?? '', group));
  return groups;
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
  private readonly overlay: HTMLElement;
  private readonly banner: HTMLElement;
  private readonly panZoom: PanZoom;
  private rendered: Rendered | null = null;
  private path = '';
  private topName = 'top';
  private chips: string[] = [];
  private view: SchematicView | null = null;
  private visual = false;
  private palette: HTMLElement | null = null;
  private paletteChips: PaletteChip[] = [];
  private paletteFor = '';
  private parts: PaletteParts = ALL_PARTS;
  private guide: Guide | null = null;
  private tools: { at: Offset; drop: Offset | null } | null = null;
  private drop: Offset | null = null;
  private nextWidth = 1;
  private readonly layer: VisualLayer;
  private settable = new Map<string, PortInfo>();
  private portValues = new Map<string, string | undefined>();
  private popover: InputPopover | null = null;
  private arrangements = new Map<string, Map<string, Offset>>();
  private terminalScale = 1;
  private wireValues = DEFAULT_WIRE_VALUES;
  private shownValues: (string | undefined)[] = [];
  private drawnBoxes: Box[] | null = null;

  constructor(private readonly callbacks: SchematicCallbacks) {
    this.world = svg('g', { class: 'world' });
    this.layer = new VisualLayer(this.world, () => ({
      view: this.view,
      layout: this.rendered?.layout ?? null,
      offsets: this.rendered?.offsets ?? new Map(),
      scale: this.panZoom.current.scale,
    }), {
      onConnect: (from, target, chip, width) => this.callbacks.onVisualConnect(from, target, chip, width),
      onMove: (from, to, chip, width) => this.callbacks.onVisualMove(from, to, chip, width),
      onDelete: (target, chip) => this.callbacks.onVisualDelete(target, chip),
      onSelect: () => this.syncSelection(),
    });
    this.stage = svg('svg', { class: 'schematic-svg' }, [this.world, this.layer.effects]);
    this.crumbs = el('nav', { class: 'crumbs', attrs: { 'aria-label': 'Hierarchy' } });
    this.overlay = el('div', { class: 'schematic-empty' });
    this.banner = el('div', { class: 'schematic-banner' });
    this.surface = el('div', { class: 'schematic-surface', attrs: { tabindex: '0', 'aria-label': 'Schematic: h j k l to pan, + - to zoom, 0 to fit' } }, [this.stage]);
    this.root = el('section', { class: 'panel schematic' }, [
      this.surface,
      el('div', { class: 'schematic-top' }, [this.crumbs, this.legend()]),
      this.overlay,
      this.banner,
    ]);
    this.panZoom = new PanZoom(this.surface, (transform, animate) => this.applyTransform(transform, animate), (target) => this.onTap(target), (target, clientX, clientY, touch) => this.grab(target, clientX, clientY, touch), (transform) => this.limited(transform));
    document.addEventListener('pointerdown', (event) => {
      if (this.tools && !(event.target as Element).closest?.('.visual-palette, .letter-keys')) this.closeTools();
      if (this.popover && !this.popover.root.contains(event.target as Node) && !(event.target as Element).closest?.('.terminal.is-settable')) this.closePopover();
    });
    this.surface.addEventListener('dblclick', (event) => this.onDoubleClick(event));
    this.surface.addEventListener('contextmenu', (event) => this.onContextMenu(event));
    this.surface.addEventListener('keydown', (event) => this.onKey(event));
    new ResizeObserver(() => this.refitIfUntouched()).observe(this.surface);
    this.showEmpty('Compile a design to see its schematic', 'The first chip in the file is shown. Pick another chip in the top-left corner, or double-click a chip name in the editor.');
    this.renderCrumbs();
  }

  get currentPath(): string {
    return this.path;
  }

  setTopName(name: string): void {
    this.topName = name;
    this.renderCrumbs();
  }

  setSettableInputs(ports: PortInfo[]): void {
    this.settable = new Map(ports.map((port) => [port.name, port]));
    this.closePopover();
    this.markSettable();
  }

  navigate(path: string): void {
    if (path === this.path) return;
    this.path = path;
    this.closePopover();
    this.renderCrumbs();
    this.markSettable();
    this.callbacks.onNavigate(path);
  }

  setChips(names: string[]): void {
    this.chips = names;
    this.renderCrumbs();
  }

  dismiss(): boolean {
    return this.closeTools() || this.closePopover();
  }

  openTools(client?: Offset): boolean {
    if (!this.palette) return false;
    if (this.guide) {
      this.palette.querySelector<HTMLElement>('button')?.focus();
      return true;
    }
    this.closePopover();
    const box = this.root.getBoundingClientRect();
    const at = client ?? { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    this.tools = { at: { x: at.x - box.left, y: at.y - box.top }, drop: client ? this.toWorld(client.x, client.y) : null };
    this.placeTools();
    if (!client) this.palette.querySelector<HTMLElement>('button')?.focus();
    return true;
  }

  private closeTools(): boolean {
    if (!this.tools) return false;
    this.tools = null;
    this.placeTools();
    return true;
  }

  private placeTools(): void {
    if (!this.palette || this.guide) return;
    this.palette.classList.toggle('is-open', this.tools !== null);
    if (!this.tools) return;
    const within = (value: number, size: number, space: number) => Math.max(TOOLS_EDGE, Math.min(value, space - size - TOOLS_EDGE));
    this.palette.style.left = `${within(this.tools.at.x, this.palette.offsetWidth, this.root.clientWidth)}px`;
    this.palette.style.top = `${within(this.tools.at.y, this.palette.offsetHeight, this.root.clientHeight)}px`;
  }

  private addFromTools(item: PaletteItem, chip: string): void {
    this.drop = this.tools?.drop ?? null;
    this.closeTools();
    this.callbacks.onVisualAdd(item, chip);
  }

  closePopover(): boolean {
    if (!this.popover) return false;
    const { popover } = this;
    this.popover = null;
    popover.remove();
    return true;
  }

  setView(view: SchematicView | null): void {
    if (!view) {
      this.showEmpty('Nothing to show here', 'This hierarchy node has no schematic. Use the breadcrumb to go back.');
      return;
    }
    this.overlay.classList.remove('is-visible');
    this.view = view;
    if (this.visual && view.chip !== this.paletteFor) this.renderPalette();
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
    this.drawnBoxes ??= this.measureBoxes();
    const content = boundsOf(this.drawnBoxes, FIT_MARGIN);
    const space = this.guideSpace(box);
    const transform = fitTransform(content.width, content.height, box.width - space.x, Math.max(160, box.height - space.y));
    this.panZoom.set({ ...transform, tx: space.x + transform.tx - content.left * transform.scale, ty: space.y + transform.ty - content.top * transform.scale }, animate);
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
    const layout = layoutView(view, this.terminalScale);
    const output = renderLayout(layout, (index) => view.edges[index]?.label);
    const scope = `${view.path}|${view.chip}`;
    const identities = nodeIdentities(view);
    const edited = this.rendered?.scope === scope;
    this.world.classList.remove('enter');
    clear(this.world);
    this.layer.select(null);
    this.world.append(output.wires, output.nodes, output.xray);
    if (!edited) {
      void this.world.getBoundingClientRect();
      this.world.classList.add('enter');
    }
    const saved = this.callbacks.savedLayout(view.chip);
    const remembered = saved ?? (this.rendered && edited ? absolutePositions(this.rendered) : null);
    const arrangement = remembered ? offsetsFromPositions(remembered, layout, identities, this.drop) : (this.arrangements.get(view.chip) ?? new Map<string, Offset>());
    this.drop = null;
    this.arrangements.set(view.chip, arrangement);
    this.shownValues = [];
    this.drawnBoxes = null;
    this.rendered = {
      key,
      layout,
      wires: output.wireElements,
      terminals: output.terminals,
      nodes: new Map(layout.nodes.map((node) => [node.id, node])),
      groups: nodeGroups(output.nodes),
      wiresByNode: wiresByNode(layout),
      offsets: arrangement,
      identities,
      scope,
    };
    for (const id of arrangement.keys()) this.placeNode(id);
    this.closePopover();
    this.markSettable();
    if (!edited) this.fit(false);
    if (saved || (this.visual && edited)) this.saveArrangement();
  }

  private saveArrangement(): void {
    if (!this.rendered || !this.view) return;
    this.callbacks.onArrange(this.view.chip, absolutePositions(this.rendered));
  }

  resetArrangement(): void {
    if (!this.rendered) return;
    const ids = [...this.rendered.offsets.keys()];
    this.rendered.offsets.clear();
    ids.forEach((id) => this.placeNode(id));
    if (this.view) this.callbacks.onArrange(this.view.chip, null);
    this.fit();
  }

  setLargeTerminals(enabled: boolean): void {
    const scale = enabled ? LARGE_TERMINAL_SCALE : 1;
    if (scale === this.terminalScale) return;
    this.terminalScale = scale;
    if (!this.view) return;
    this.rebuild(this.view, structureKey(this.view));
    this.updateValues(this.view);
  }

  setWireValues(values: WireValues): void {
    this.wireValues = values;
    if (this.view) this.updateValues(this.view);
  }

  setGuide(guide: Guide | null): void {
    if (guide === this.guide) return;
    this.guide?.root.remove();
    this.guide = guide;
    this.tools = null;
    if (guide) this.root.append(guide.root);
    this.renderPalette();
    this.refitIfUntouched();
  }

  private guideSpace(box: DOMRect): Offset {
    const guide = this.guide?.root.getBoundingClientRect();
    if (!guide) return { x: 0, y: 0 };
    return guide.width < box.width / 2 ? { x: guide.right - box.left, y: 0 } : { x: 0, y: guide.bottom - box.top };
  }

  setVisual(enabled: boolean, chips: PaletteChip[], parts: PaletteParts = ALL_PARTS): void {
    const toggled = enabled !== this.visual;
    this.visual = enabled;
    this.paletteChips = chips;
    this.parts = parts;
    this.root.classList.toggle('is-visual', enabled);
    this.renderPalette();
    if (toggled) this.refitIfUntouched();
  }

  private renderPalette(): void {
    this.palette?.remove();
    this.palette = null;
    this.paletteFor = this.view?.chip ?? '';
    if (!this.visual || !this.view) return;
    const chip = this.view.chip;
    const others = this.paletteChips.filter((candidate) => candidate.name !== chip);
    this.palette = createPalette(others, this.parts, {
      onAdd: (item) => this.addFromTools(item, chip),
      onWidth: (width) => this.changeWidth(width, chip),
      onOpen: () => {
        this.closeTools();
        this.openBlock(this.selectedPath);
      },
      onUndo: () => this.callbacks.onVisualUndo(),
      onDelete: () => {
        this.closeTools();
        this.layer.deleteSelected();
      },
    });
    (this.guide?.dock ?? this.root).append(this.palette);
    this.syncSelection();
    this.placeTools();
  }

  private get selectedPath(): string | undefined {
    return this.rendered?.groups.get(this.layer.selection ?? '')?.dataset.path;
  }

  private get selectedPort(): (PortTarget & { width: number }) | null {
    const id = this.layer.selection ?? '';
    const port = this.view?.ports.find((candidate) => `${candidate.dir}:${candidate.name}` === id);
    return port ? { kind: port.dir === 'in' ? 'input' : 'output', name: port.name, width: port.width } : null;
  }

  private changeWidth(width: number, chip: string): void {
    const port = this.selectedPort;
    if (port) this.callbacks.onVisualWidth({ kind: port.kind, name: port.name }, width, chip);
    else this.nextWidth = width;
  }

  private syncSelection(): void {
    const width = this.palette?.querySelector<HTMLSelectElement>('.palette-width');
    if (width) showWidth(width, this.selectedPort?.width ?? this.nextWidth);
    this.palette?.querySelector('.palette-delete')?.classList.toggle('is-disabled', this.layer.selection === null);
    this.palette?.querySelector('.palette-open')?.classList.toggle('is-disabled', this.selectedPath === undefined);
  }

  private grab(target: Element, clientX: number, clientY: number, touch: boolean): DragMove | null {
    const nearby = this.visual && touch ? this.layer.grabNearPort(this.toWorld(clientX, clientY)) : null;
    if (nearby) return nearby;
    const wire = this.visual ? target.closest<SVGGElement>('.wire')?.dataset.index : undefined;
    if (wire !== undefined) return this.layer.grabWire(Number(wire), this.toWorld(clientX, clientY));
    const input = this.visual ? target.closest<SVGElement>('.port-in') : null;
    const node = input?.closest<SVGGElement>('.node')?.dataset.id;
    const moving = input && node ? this.layer.grabInput(node, input.dataset.port ?? '') : null;
    return moving ?? this.grabNode(target);
  }

  private limited(transform: Transform): Transform {
    this.drawnBoxes ??= this.measureBoxes();
    return keepVisible(transform, this.drawnBoxes, this.surface.clientWidth, this.surface.clientHeight);
  }

  private measureBoxes(): Box[] {
    if (!this.rendered) return [];
    const { layout, nodes, offsets } = this.rendered;
    const blocks = layout.nodes.map((node) => {
      const offset = offsets.get(node.id) ?? { x: 0, y: 0 };
      return { left: node.left + offset.x, top: node.top + offset.y, width: node.width, height: node.height };
    });
    return [...blocks, ...layout.wires.flatMap((wire) => wireBoxes(movedWirePath(wire, nodes, offsets)))];
  }

  private toWorld(clientX: number, clientY: number): { x: number; y: number } {
    const box = this.surface.getBoundingClientRect();
    const { tx, ty, scale } = this.panZoom.current;
    return { x: (clientX - box.left - tx) / scale, y: (clientY - box.top - ty) / scale };
  }

  private grabNode(target: Element): DragMove | null {
    const id = target.closest<SVGGElement>('.node')?.dataset.id;
    const offsets = this.rendered?.offsets;
    if (!id || !offsets) return null;
    const port = target.closest<SVGElement>('.port-out')?.dataset.port;
    if (this.visual && port !== undefined) return this.layer.drawWire(id, port);
    const origin = offsets.get(id) ?? { x: 0, y: 0 };
    return {
      move: (dx, dy) => {
        offsets.set(id, snapped({ x: origin.x + dx, y: origin.y + dy }));
        this.placeNode(id);
        if (this.popover) this.placePopover();
      },
      end: () => this.saveArrangement(),
    };
  }

  private placeNode(id: string): void {
    if (!this.rendered) return;
    this.drawnBoxes = null;
    const { groups, offsets, wiresByNode: attached, nodes, wires } = this.rendered;
    const offset = offsets.get(id) ?? { x: 0, y: 0 };
    groups.get(id)?.setAttribute('transform', `translate(${offset.x} ${offset.y})`);
    for (const wire of attached.get(id) ?? []) {
      const elements = wires.get(wire.index);
      if (!elements) continue;
      const path = movedWirePath(wire, nodes, offsets);
      elements.paths.forEach((element) => element.setAttribute('d', path));
      const from = offsets.get(wire.from) ?? { x: 0, y: 0 };
      const to = offsets.get(wire.to) ?? { x: 0, y: 0 };
      elements.label?.setAttribute('transform', `translate(${from.x} ${from.y})`);
      elements.labelBox?.setAttribute('transform', `translate(${from.x} ${from.y})`);
      elements.slice?.setAttribute('transform', `translate(${to.x} ${to.y})`);
    }
  }

  private updateValues(view: SchematicView): void {
    if (!this.rendered) return;
    const showing = showsWireValues(this.wireValues, view.edges.length);
    this.root.classList.toggle('hides-wire-values', !showing);
    if (showing) this.updateWires(view);
    for (const port of view.ports) this.updateTerminal(`${port.dir}:${port.name}`, port.value);
    this.portValues = new Map(view.ports.filter((port) => port.dir === 'in').map((port) => [port.name, port.value]));
    if (this.popover) this.popover.update(parseHex(this.portValues.get(this.popover.port.name)));
  }

  private updateWires(view: SchematicView): void {
    view.edges.forEach((edge, index) => {
      if (index in this.shownValues && this.shownValues[index] === edge.value) return;
      this.shownValues[index] = edge.value;
      const elements = this.rendered?.wires.get(index);
      if (!elements) return;
      const high = isHigh(edge.value);
      elements.group.classList.toggle('is-high', high);
      elements.xray.classList.toggle('is-high', high);
      if (!elements.label || !elements.labelBox) return;
      const text = formatDecimal(parseHex(edge.value));
      if (elements.label.textContent === text) return;
      elements.label.textContent = text;
      elements.labelBox.setAttribute('width', String(labelWidth(text)));
    });
  }

  private get inputsEditable(): boolean {
    return this.path === '';
  }

  private markSettable(): void {
    if (!this.rendered) return;
    for (const [id, terminal] of this.rendered.terminals) {
      const port = id.startsWith('in:') && this.inputsEditable ? this.settable.get(id.slice(3)) : undefined;
      terminal.group.classList.toggle('is-settable', port !== undefined);
      terminal.group.querySelector('title')?.remove();
      if (port) terminal.group.append(svg('title', {}, [port.width === 1 ? `${port.name} · click to toggle` : `${port.name}[${port.width}] · click to edit`]));
    }
  }

  private onTap(target: Element): void {
    if (this.visual) this.layer.select(target);
    const terminal = target.closest<SVGGElement>('.terminal.is-settable');
    const port = terminal ? this.settable.get(terminal.dataset.id?.slice(3) ?? '') : undefined;
    if (!terminal || !port || !this.inputsEditable) return;
    if (port.width === 1) {
      this.commitInput(port, parseHex(this.portValues.get(port.name)) ^ 1n);
      return;
    }
    if (this.popover?.port.name === port.name) {
      this.closePopover();
      return;
    }
    this.openPopover(port, terminal);
  }

  private commitInput(port: PortInfo, value: bigint): void {
    const hex = formatHex(value, port.width);
    this.portValues.set(port.name, hex);
    this.updateTerminal(`in:${port.name}`, hex);
    this.popover?.update(value);
    this.callbacks.onInput(port.name, hex, port.width);
  }

  private openPopover(port: PortInfo, terminal: SVGGElement): void {
    this.closePopover();
    const popover = createInputPopover(port, () => parseHex(this.portValues.get(port.name)), (value) => this.commitInput(port, value), () => this.closePopover());
    this.popover = popover;
    this.root.append(popover.root);
    popover.update(parseHex(this.portValues.get(port.name)));
    popover.root.dataset.anchor = terminal.dataset.id ?? '';
    this.placePopover();
    popover.focus();
    requestAnimationFrame(() => popover.root.classList.add('is-open'));
  }

  private placePopover(): void {
    const anchorId = this.popover?.root.dataset.anchor;
    const terminal = anchorId ? this.rendered?.terminals.get(anchorId) : undefined;
    if (!this.popover || !terminal) return;
    this.popover.place(terminal.group.getBoundingClientRect(), this.root.getBoundingClientRect());
  }

  private updateTerminal(id: string, value: string | undefined): void {
    const terminal = this.rendered?.terminals.get(id);
    if (!terminal?.valueText) return;
    const high = isHigh(value);
    terminal.group.classList.toggle('is-high', high);
    terminal.valueText.textContent = formatDecimal(parseHex(value));
  }

  private applyTransform(transform: Transform, animate: boolean): void {
    this.world.classList.toggle('animating', animate);
    this.world.classList.toggle('is-far', transform.scale < FAR_SCALE && (this.rendered?.layout.wires.length ?? 0) > FAR_WIRES);
    this.world.style.transform = `translate(${transform.tx}px, ${transform.ty}px) scale(${transform.scale})`;
    this.layer.effects.style.transform = this.world.style.transform;
    const grid = 22 * transform.scale;
    this.surface.style.backgroundSize = `${grid}px ${grid}px`;
    this.surface.style.backgroundPosition = `${transform.tx}px ${transform.ty}px`;
    if (this.popover) requestAnimationFrame(() => this.placePopover());
    if (!animate) this.surface.dataset.fitted = 'false';
  }

  private refitIfUntouched(): void {
    if (this.surface.dataset.fitted !== 'false') this.fit(false);
  }

  focus(): void {
    this.surface.focus();
  }

  private onKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (this.visual && this.layer.selection !== null && (event.key === 'Delete' || event.key === 'Backspace')) {
      event.preventDefault();
      event.stopPropagation();
      this.layer.deleteSelected();
      return;
    }
    const step = event.shiftKey ? 240 : 80;
    const moves: Record<string, () => void> = {
      h: () => this.panZoom.panBy(step, 0),
      l: () => this.panZoom.panBy(-step, 0),
      k: () => this.panZoom.panBy(0, step),
      j: () => this.panZoom.panBy(0, -step),
      '+': () => this.panZoom.zoomBy(1.25),
      '=': () => this.panZoom.zoomBy(1.25),
      '-': () => this.panZoom.zoomBy(1 / 1.25),
      '0': () => this.fit(),
    };
    const alias: Record<string, string> = { ArrowLeft: 'h', ArrowRight: 'l', ArrowUp: 'k', ArrowDown: 'j', H: 'h', J: 'j', K: 'k', L: 'l' };
    const move = moves[alias[event.key] ?? event.key];
    if (!move) return;
    event.preventDefault();
    event.stopPropagation();
    move();
  }

  private onDoubleClick(event: MouseEvent): void {
    const chip = (event.target as Element).closest<SVGGElement>('.node-chip');
    const path = chip?.dataset.path;
    if (path) this.openBlock(path);
    else if ((event.target as Element).closest('.node')) return;
    else if (!this.visual) this.fit();
    else if (!this.guide) this.openTools({ x: event.clientX, y: event.clientY });
  }

  private onContextMenu(event: MouseEvent): void {
    if (!this.visual) return;
    event.preventDefault();
    this.layer.select(event.target as Element);
    if (!this.guide) this.openTools({ x: event.clientX, y: event.clientY });
  }

  private openBlock(path: string | undefined): void {
    if (!path) return;
    const chip = this.view?.nodes.find((node) => node.path === path)?.chip;
    if (this.visual && chip) this.callbacks.onOpenBlock(chip, path);
    else this.navigate(path);
  }

  private renderCrumbs(): void {
    const parts = this.path === '' ? [] : this.path.split('/');
    const items: Node[] = [this.chipPicker(parts.length === 0)];
    parts.forEach((part, i) => {
      items.push(icon(ICONS.chevronRight, 'crumb-sep'));
      items.push(this.crumb(part, parts.slice(0, i + 1).join('/'), i === parts.length - 1, false));
    });
    this.crumbs.replaceChildren(...items);
  }

  private chipPicker(current: boolean): HTMLElement {
    const names = this.chips.includes(this.topName) ? this.chips : [this.topName, ...this.chips];
    const select = el('select', { class: 'chip-select', attrs: { 'aria-label': 'Chip to simulate' } }, names.map((name) => el('option', { text: name, attrs: { value: name } })));
    select.append(el('option', { text: '+ New chip…', attrs: { value: NEW_CHIP } }));
    select.value = this.topName;
    const field = createNameField({
      placeholder: 'Chip name',
      submitLabel: 'Create chip',
      onSubmit: (name) => this.callbacks.onNewChip(name),
      onNaming: (naming) => picker.classList.toggle('is-naming', naming),
    });
    select.addEventListener('change', () => {
      if (select.value !== NEW_CHIP) return this.callbacks.onPickChip(select.value);
      select.value = this.topName;
      field.start();
    });
    const home = el('button', { class: 'chip-home', title: 'Back', attrs: { 'aria-label': 'Back' }, on: { click: () => (this.path === '' ? this.callbacks.onBack() : this.navigate('')) } }, [icon(ICONS.layers)]);
    const picker = el('div', { class: `crumb chip-picker is-root${current ? ' is-current' : ''}`, title: 'Pick the chip to simulate, or create a new one' }, [home, select, field.input, icon(ICONS.chevronDown, 'icon chip-caret')]);
    return picker;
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
}
