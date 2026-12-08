import { svg } from '../util/dom';
import { TERMINAL_HEIGHT, type Layout, type PlacedNode, type PlacedPort, type PlacedWire } from './layout';

const GATE_SYMBOL: Record<string, string> = {
  and: '&', nand: '&', or: '≥1', nor: '≥1', xor: '=1', xnor: '=1', not: '1', buf: '1',
};

const INVERTED = new Set(['nand', 'nor', 'xnor', 'not']);

export interface WireElements {
  group: SVGGElement;
  xray: SVGGElement;
  paths: SVGPathElement[];
  slice: SVGTextElement | null;
  label: SVGTextElement | null;
  labelBox: SVGRectElement | null;
}

export interface TerminalElements {
  group: SVGGElement;
  valueText: SVGTextElement | null;
}

function textNode(content: string, attrs: Record<string, string | number>): SVGTextElement {
  const element = svg('text', attrs);
  element.textContent = content;
  return element;
}

function portDot(port: PlacedPort, side: 'in' | 'out'): SVGElement {
  return svg('circle', { class: `port-dot port-${side}`, cx: port.cx, cy: port.cy, r: port.width > 1 ? 3.6 : 3, 'data-port': port.name });
}

function portLabel(port: PlacedPort, side: 'in' | 'out', withWidth: boolean): SVGTextElement {
  const label = withWidth && port.width > 1 ? `${port.name}[${port.width}]` : port.name;
  const offset = side === 'in' ? 10 : -10;
  return textNode(label, {
    class: 'port-label',
    x: port.cx + offset,
    y: port.cy + 3.5,
    'text-anchor': side === 'in' ? 'start' : 'end',
  });
}

type LabelMode = 'none' | 'names' | 'full';

function portsOf(node: PlacedNode, mode: LabelMode): SVGElement[] {
  const labelSide = (count: number) => mode === 'full' || (mode === 'names' && count > 1);
  const showIn = labelSide(node.inputs.length);
  const showOut = labelSide(node.outputs.length);
  const inputs = node.inputs.flatMap((port) => [portDot(port, 'in'), ...(showIn ? [portLabel(port, 'in', mode === 'full')] : [])]);
  const outputs = node.outputs.flatMap((port) => [portDot(port, 'out'), ...(showOut ? [portLabel(port, 'out', mode === 'full')] : [])]);
  return [...inputs, ...outputs];
}

function frame(node: PlacedNode, radius: number, extraClass = ''): SVGRectElement {
  return svg('rect', {
    class: `node-frame ${extraClass}`,
    x: node.left,
    y: node.top,
    width: node.width,
    height: node.height,
    rx: radius,
  });
}

function chipNode(node: PlacedNode): SVGElement[] {
  const header = svg('path', {
    class: 'chip-header',
    d: `M${node.left + 1},${node.top + 30} V${node.top + 11} a10,10 0 0 1 10,-10 H${node.left + node.width - 11} a10,10 0 0 1 10,10 V${node.top + 30} Z`,
  });
  return [
    frame(node, 11, 'chip-frame'),
    header,
    svg('line', { class: 'chip-divider', x1: node.left, x2: node.left + node.width, y1: node.top + 30, y2: node.top + 30 }),
    textNode(node.title, { class: 'chip-title', x: node.left + 12, y: node.top + 19 }),
    textNode(node.subtitle, { class: 'chip-sub', x: node.left + node.width - 12, y: node.top + 19, 'text-anchor': 'end' }),
    ...portsOf(node, 'full'),
  ];
}

function gateNode(node: PlacedNode): SVGElement[] {
  const centerX = node.left + node.width / 2;
  const centerY = node.top + node.height / 2;
  const bubble = INVERTED.has(node.kind)
    ? [svg('circle', { class: 'gate-bubble', cx: node.left + node.width + 4, cy: node.outputs[0]?.cy ?? centerY, r: 3.6 })]
    : [];
  return [
    frame(node, 9, 'gate-frame'),
    textNode(GATE_SYMBOL[node.kind] ?? node.kind, { class: 'gate-symbol', x: centerX, y: centerY + 1, 'text-anchor': 'middle' }),
    textNode(node.subtitle, { class: 'gate-caption', x: centerX, y: centerY + 14, 'text-anchor': 'middle' }),
    ...bubble,
    ...portsOf(node, 'none'),
  ];
}

function regNode(node: PlacedNode): SVGElement[] {
  const clockY = node.top + node.height - 2;
  return [
    frame(node, 8, 'reg-frame'),
    textNode('REG', { class: 'block-symbol', x: node.left + node.width / 2, y: node.top + node.height / 2 + 1, 'text-anchor': 'middle' }),
    textNode(node.subtitle, { class: 'block-caption', x: node.left + node.width / 2, y: node.top + node.height / 2 + 14, 'text-anchor': 'middle' }),
    svg('path', { class: 'reg-clock', d: `M${node.left + node.width / 2 - 6},${clockY} L${node.left + node.width / 2},${clockY - 7} L${node.left + node.width / 2 + 6},${clockY}` }),
    ...portsOf(node, 'names'),
  ];
}

function constNode(node: PlacedNode): SVGElement[] {
  return [
    frame(node, node.height / 2, 'const-frame'),
    textNode(node.title, { class: 'const-text', x: node.left + node.width / 2, y: node.top + node.height / 2 + 4, 'text-anchor': 'middle' }),
    ...portsOf(node, 'none'),
  ];
}

function blockNode(node: PlacedNode): SVGElement[] {
  const symbol = node.title;
  return [
    frame(node, 9, 'block-frame'),
    textNode(symbol, { class: 'block-symbol', x: node.left + node.width / 2, y: node.top + node.height / 2 + 1, 'text-anchor': 'middle' }),
    textNode(node.subtitle, { class: 'block-caption', x: node.left + node.width / 2, y: node.top + node.height / 2 + 14, 'text-anchor': 'middle' }),
    ...portsOf(node, 'names'),
  ];
}

export function renderTerminal(node: PlacedNode): TerminalElements {
  const isInput = node.role === 'input';
  const scale = node.height / TERMINAL_HEIGHT;
  const group = svg('g', { class: `node terminal terminal-${node.role}`, 'data-id': node.id });
  const shape = svg('path', { class: 'terminal-frame', d: terminalShape(node, isInput, scale) });
  const nameX = isInput ? node.left + 12 * scale : node.left + 20 * scale;
  const baseline = node.top + node.height / 2 + 4 * scale;
  const name = textNode(node.title, { class: 'terminal-name', x: nameX, y: baseline, style: `font-size: ${11.5 * scale}px` });
  const valueText = textNode('', {
    class: 'terminal-value',
    x: isInput ? node.left + node.width - 16 * scale : node.left + node.width - 10 * scale,
    y: baseline,
    'text-anchor': 'end',
    style: `font-size: ${11 * scale}px`,
  });
  group.append(shape, name, valueText, ...portsOf(node, 'none'));
  return { group, valueText };
}

function terminalShape(node: PlacedNode, isInput: boolean, scale: number): string {
  const { left, top, width, height } = node;
  const tip = 10 * scale;
  const radius = 7 * scale;
  if (isInput) {
    return `M${left + radius},${top} H${left + width - tip} L${left + width},${top + height / 2} L${left + width - tip},${top + height} H${left + radius} a${radius},${radius} 0 0 1 -${radius},-${radius} V${top + radius} a${radius},${radius} 0 0 1 ${radius},-${radius} Z`;
  }
  return `M${left},${top + height / 2} L${left + tip},${top} H${left + width - radius} a${radius},${radius} 0 0 1 ${radius},${radius} V${top + height - radius} a${radius},${radius} 0 0 1 -${radius},${radius} H${left + tip} Z`;
}

export function renderNode(node: PlacedNode): SVGGElement {
  const builders: Record<string, (placed: PlacedNode) => SVGElement[]> = {
    chip: chipNode,
    gate: gateNode,
    reg: regNode,
    const: constNode,
    block: blockNode,
  };
  const parts = (builders[node.role] ?? blockNode)(node);
  const attrs: Record<string, string> = { class: `node node-${node.role}`, 'data-id': node.id };
  if (node.path) attrs['data-path'] = node.path;
  return svg('g', attrs, parts);
}

export function renderWire(wire: PlacedWire, sliceLabel: string | undefined): WireElements {
  const bus = wire.width > 1;
  const group = svg('g', { class: `wire ${bus ? 'is-bus' : 'is-bit'}${wire.back ? ' is-back' : ''}`, 'data-index': wire.index });
  const paths = ['wire-hit', 'wire-halo', 'wire-core', 'wire-flow'].map((name) => svg('path', { class: name, d: wire.d }));
  group.append(...paths);
  const xrayPath = svg('path', { class: 'wire-core', d: wire.d });
  const xray = svg('g', { class: `wire wire-xray ${bus ? 'is-bus' : 'is-bit'}`, 'data-index': wire.index }, [xrayPath]);
  paths.push(xrayPath);
  const slice = sliceLabel ? textNode(sliceLabel, { class: 'wire-slice', x: wire.end.cx - 10, y: wire.end.cy - 6, 'text-anchor': 'end' }) : null;
  if (slice) group.append(slice);
  if (!bus || !wire.showValue) return { group, xray, paths, slice, label: null, labelBox: null };
  const labelBox = svg('rect', { class: 'wire-label-box', x: wire.start.cx + 8, y: wire.start.cy - 19, height: 15, rx: 4, width: 30 });
  const label = textNode('', { class: 'wire-label', x: wire.start.cx + 13, y: wire.start.cy - 8 });
  group.append(labelBox, label);
  return { group, xray, paths, slice, label, labelBox };
}

export function renderDefs(): SVGDefsElement {
  const glow = svg('filter', { id: 'wire-glow', x: '-50%', y: '-50%', width: '200%', height: '200%' }, [
    svg('feGaussianBlur', { stdDeviation: 3.2 }),
  ]);
  const chipGradient = svg('linearGradient', { id: 'chip-fill', x1: 0, y1: 0, x2: 0, y2: 1 }, [
    svg('stop', { offset: 0, 'stop-color': '#1b1f2b' }),
    svg('stop', { offset: 1, 'stop-color': '#141720' }),
  ]);
  const headerGradient = svg('linearGradient', { id: 'chip-header-fill', x1: 0, y1: 0, x2: 1, y2: 0 }, [
    svg('stop', { offset: 0, 'stop-color': 'rgba(124,140,255,0.16)' }),
    svg('stop', { offset: 1, 'stop-color': 'rgba(124,140,255,0.03)' }),
  ]);
  const shadow = svg('filter', { id: 'node-shadow', x: '-20%', y: '-20%', width: '140%', height: '160%' }, [
    svg('feDropShadow', { dx: 0, dy: 6, stdDeviation: 8, 'flood-color': '#000', 'flood-opacity': 0.45 }),
  ]);
  return svg('defs', {}, [glow, chipGradient, headerGradient, shadow]);
}

export function renderLayout(layout: Layout, sliceLabels: (index: number) => string | undefined): {
  wires: SVGGElement;
  nodes: SVGGElement;
  xray: SVGGElement;
  wireElements: Map<number, WireElements>;
  terminals: Map<string, TerminalElements>;
} {
  const wireLayer = svg('g', { class: 'wire-layer' });
  const nodeLayer = svg('g', { class: 'node-layer' });
  const xrayLayer = svg('g', { class: 'wire-xray-layer' });
  const wireElements = new Map<number, WireElements>();
  const terminals = new Map<string, TerminalElements>();
  for (const wire of layout.wires) {
    const elements = renderWire(wire, sliceLabels(wire.index));
    wireElements.set(wire.index, elements);
    wireLayer.append(elements.group);
    xrayLayer.append(elements.xray);
  }
  for (const node of layout.nodes) {
    if (node.role === 'input' || node.role === 'output') {
      const elements = renderTerminal(node);
      terminals.set(node.id, elements);
      nodeLayer.append(elements.group);
      continue;
    }
    nodeLayer.append(renderNode(node));
  }
  return { wires: wireLayer, nodes: nodeLayer, xray: xrayLayer, wireElements, terminals };
}
