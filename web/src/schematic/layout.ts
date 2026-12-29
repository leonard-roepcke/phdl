import type { PortInfo, SchematicView, ViewEdge, ViewNode } from '../engine/types';
import { MAX_SHOWN_DIGITS, decimalDigits } from '../util/hex';

export type NodeRole = 'input' | 'output' | 'chip' | 'gate' | 'reg' | 'const' | 'block';

export interface PlacedPort extends PortInfo {
  cx: number;
  cy: number;
}

export interface PlacedNode {
  id: string;
  role: NodeRole;
  kind: string;
  title: string;
  subtitle: string;
  path?: string;
  left: number;
  top: number;
  width: number;
  height: number;
  inputs: PlacedPort[];
  outputs: PlacedPort[];
}

export interface PlacedWire {
  index: number;
  from: string;
  fromPort: string;
  to: string;
  toPort: string;
  floor: number;
  d: string;
  start: { cx: number; cy: number };
  end: { cx: number; cy: number };
  width: number;
  back: boolean;
  showValue: boolean;
}

export interface Layout {
  nodes: PlacedNode[];
  wires: PlacedWire[];
  width: number;
  height: number;
}

interface GraphNode {
  id: string;
  role: NodeRole;
  kind: string;
  title: string;
  subtitle: string;
  path?: string;
  inputs: PortInfo[];
  outputs: PortInfo[];
  width: number;
  height: number;
}

interface GraphEdge {
  index: number;
  from: string;
  fromPort: string;
  to: string;
  toPort: string;
  width: number;
}

const GATE_OPS = new Set(['and', 'or', 'xor', 'nand', 'nor', 'xnor', 'not', 'buf']);
const COLUMN_GAP = 84;
const ROW_GAP = 22;
const MARGIN = 40;
const HEADER = 34;
const PORT_PITCH = 22;
const PORT_LABEL_INSET = 12;
const PORT_CHAR_WIDTH = 6.4;
const PORT_LABEL_GAP = 28;
export const TERMINAL_HEIGHT = 28;

const BLOCK_SYMBOL: Record<string, string> = {
  add: '+', sub: '−', mux: 'MUX', ram: 'RAM', rom: 'ROM', slice: '[ : ]', cat: '{ , }',
};

const LABELLED_BLOCKS = new Set(['eq', 'cmp', 'shl', 'shr', 'reduce', 'neg']);

export function canonicalKind(node: ViewNode): string {
  if (node.kind === 'gate') return (node.op ?? 'nand').replace(/_$/, '');
  return node.kind;
}

export function roleOf(node: ViewNode): NodeRole {
  const kind = canonicalKind(node);
  if (kind === 'chip' || kind === 'reg' || kind === 'const') return kind;
  return GATE_OPS.has(kind) ? 'gate' : 'block';
}

function blockSymbol(node: ViewNode, kind: string): string {
  if (LABELLED_BLOCKS.has(kind)) return node.label ?? node.op ?? kind;
  return BLOCK_SYMBOL[kind] ?? kind.toUpperCase();
}

function nodeTitle(node: ViewNode, role: NodeRole, kind: string): string {
  if (role === 'chip') return node.label ?? node.chip ?? node.id;
  if (role === 'const') return node.label ?? node.op ?? '0';
  if (role === 'block') return blockSymbol(node, kind);
  return kind;
}

function nodeSubtitle(node: ViewNode, role: NodeRole, kind: string): string {
  if (role === 'chip') return node.chip ?? '';
  if (kind === 'ram' || kind === 'rom') return node.name ? `${node.name} · ${node.label?.replace(/^\w+ /, '') ?? ''}` : node.label ?? '';
  if (role === 'reg') return [node.name, node.label?.replace(/^reg ?/, '')].filter(Boolean).join(' · ');
  return node.name ?? (role === 'gate' ? kind : '');
}

function terminalWidth(name: string, width: number): number {
  const digits = width === 1 ? 1 : Math.min(MAX_SHOWN_DIGITS, decimalDigits(width));
  return Math.max(74, 42 + name.length * 7.2 + digits * 6.8);
}

function nodeSize(role: NodeRole, ports: number, title: string, subtitle = ''): { width: number; height: number } {
  const rows = Math.max(1, ports);
  if (role === 'const') return { width: Math.max(44, 22 + title.length * 8), height: 28 };
  if (role === 'gate') return { width: Math.max(62, 18 + subtitle.length * 6), height: Math.max(44, rows * 16 + 14) };
  if (role === 'chip') return { width: Math.max(140, 40 + title.length * 7.2 + subtitle.length * 7), height: HEADER + rows * PORT_PITCH + 10 };
  return { width: Math.max(84, 24 + Math.max(title.length * 9, subtitle.length * 6)), height: Math.max(50, 22 + rows * PORT_PITCH) };
}

function portLabelLength(port: PortInfo): number {
  return port.name.length + (port.width > 1 ? String(port.width).length + 2 : 0);
}

function chipPortsWidth(inputs: PortInfo[], outputs: PortInfo[]): number {
  const longest = (ports: PortInfo[]) => Math.max(0, ...ports.map(portLabelLength));
  return 2 * PORT_LABEL_INSET + (longest(inputs) + longest(outputs)) * PORT_CHAR_WIDTH + PORT_LABEL_GAP;
}

function toGraphNode(node: ViewNode): GraphNode {
  const role = roleOf(node);
  const kind = canonicalKind(node);
  const title = nodeTitle(node, role, kind);
  const subtitle = nodeSubtitle(node, role, kind);
  const size = nodeSize(role, Math.max(node.inputs.length, node.outputs.length), title, subtitle);
  if (role === 'chip') size.width = Math.max(size.width, chipPortsWidth(node.inputs, node.outputs));
  return { id: node.id, role, kind, title, subtitle, path: node.path, inputs: node.inputs, outputs: node.outputs, ...size };
}

function scaled(size: { width: number; height: number }, scale: number): { width: number; height: number } {
  return { width: size.width * scale, height: size.height * scale };
}

function terminalNodes(view: SchematicView, scale: number): GraphNode[] {
  return view.ports.map((port) => {
    const role: NodeRole = port.dir === 'in' ? 'input' : 'output';
    const portList = [{ name: port.name, width: port.width }];
    return {
      id: `${port.dir}:${port.name}`,
      role,
      kind: role,
      title: port.name,
      subtitle: port.width > 1 ? `[${port.width}]` : '',
      inputs: role === 'output' ? portList : [],
      outputs: role === 'input' ? portList : [],
      ...scaled({ width: terminalWidth(port.name, port.width), height: TERMINAL_HEIGHT }, scale),
    };
  });
}

function endpointId(end: { node: string; port: string }): string {
  if (end.node === 'in') return `in:${end.port}`;
  if (end.node === 'out') return `out:${end.port}`;
  return end.node;
}

function toGraphEdges(edges: ViewEdge[], known: Set<string>): GraphEdge[] {
  return edges
    .map((edge, index) => ({
      index,
      from: endpointId(edge.from),
      fromPort: edge.from.port,
      to: endpointId(edge.to),
      toPort: edge.to.port,
      width: edge.width,
    }))
    .filter((edge) => known.has(edge.from) && known.has(edge.to));
}

function findBackEdges(nodes: GraphNode[], edges: GraphEdge[]): Set<number> {
  const registers = new Set(nodes.filter((node) => node.role === 'reg').map((node) => node.id));
  const stateEdges = edges.filter((edge) => registers.has(edge.from) && !edge.to.startsWith('out:'));
  const outgoing = groupBy(edges.filter((edge) => !stateEdges.includes(edge)), (edge) => edge.from);
  const state = new Map<string, 'active' | 'done'>();
  const back = new Set<number>(stateEdges.map((edge) => edge.index));
  const visit = (id: string): void => {
    state.set(id, 'active');
    for (const edge of outgoing.get(id) ?? []) {
      const target = state.get(edge.to);
      if (target === 'active') back.add(edge.index);
      else if (target === undefined) visit(edge.to);
    }
    state.set(id, 'done');
  };
  const ordered = [...nodes].sort((left, right) => rootRank(left) - rootRank(right));
  ordered.forEach((node) => state.has(node.id) || visit(node.id));
  return back;
}

function rootRank(node: GraphNode): number {
  if (node.role === 'input') return 0;
  if (node.role === 'reg' || node.role === 'const') return 1;
  return 2;
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const name = key(item);
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  return groups;
}

function assignLayers(nodes: GraphNode[], edges: GraphEdge[]): Map<string, number> {
  const layers = new Map<string, number>();
  const incoming = groupBy(edges, (edge) => edge.to);
  const resolve = (id: string, guard: Set<string>): number => {
    const known = layers.get(id);
    if (known !== undefined) return known;
    if (guard.has(id)) return 1;
    guard.add(id);
    const preds = (incoming.get(id) ?? []).map((edge) => resolve(edge.from, guard) + 1);
    const layer = Math.max(1, ...preds);
    layers.set(id, layer);
    return layer;
  };
  for (const node of nodes) {
    if (node.role === 'input') layers.set(node.id, 0);
  }
  nodes.filter((node) => node.role !== 'output').forEach((node) => resolve(node.id, new Set()));
  const deepest = Math.max(0, ...[...layers.values()]);
  nodes.filter((node) => node.role === 'output').forEach((node) => layers.set(node.id, deepest + 1));
  return pullSourcesRight(nodes, edges, layers);
}

function pullSourcesRight(nodes: GraphNode[], edges: GraphEdge[], layers: Map<string, number>): Map<string, number> {
  const outgoing = groupBy(edges, (edge) => edge.from);
  const result = new Map(layers);
  for (const node of nodes) {
    if (node.role !== 'const') continue;
    const targets = (outgoing.get(node.id) ?? []).map((edge) => result.get(edge.to) ?? 1);
    if (targets.length > 0) result.set(node.id, Math.max(1, Math.min(...targets) - 1));
  }
  return result;
}

function bucketByLayer(nodes: GraphNode[], layers: Map<string, number>): GraphNode[][] {
  const columns: GraphNode[][] = [];
  for (const node of nodes) {
    const layer = layers.get(node.id) ?? 0;
    columns[layer] = [...(columns[layer] ?? []), node];
  }
  return [...columns].map((column) => column ?? []);
}

function barycenter(node: GraphNode, neighbours: Map<string, GraphEdge[]>, rank: Map<string, number>, pick: (edge: GraphEdge) => string): number {
  const positions = (neighbours.get(node.id) ?? []).map((edge) => rank.get(pick(edge))).filter((value): value is number => value !== undefined);
  if (positions.length === 0) return rank.get(node.id) ?? 0;
  return positions.reduce((sum, value) => sum + value, 0) / positions.length;
}

function rankOf(columns: GraphNode[][]): Map<string, number> {
  const rank = new Map<string, number>();
  columns.forEach((column) => column.forEach((node, i) => rank.set(node.id, (i + 0.5) / column.length)));
  return rank;
}

function orderColumns(columns: GraphNode[][], edges: GraphEdge[]): GraphNode[][] {
  const forward = edges;
  const incoming = groupBy(forward, (edge) => edge.to);
  const outgoing = groupBy(forward, (edge) => edge.from);
  let ordered = columns;
  for (let sweep = 0; sweep < 6; sweep++) {
    const rank = rankOf(ordered);
    const down = sweep % 2 === 0;
    ordered = ordered.map((column) => {
      if (column.some((node) => node.role === 'input')) return column;
      const score = (node: GraphNode) =>
        down ? barycenter(node, incoming, rank, (edge) => edge.from) : barycenter(node, outgoing, rank, (edge) => edge.to);
      return [...column].sort((left, right) => score(left) - score(right));
    });
  }
  return ordered;
}

function placePorts(ports: PortInfo[], left: number, top: number, height: number, offset: number, role: NodeRole, rows: number): PlacedPort[] {
  if (role === 'chip') return placeChipPorts(ports, left + offset, top, rows);
  const pitch = height / Math.max(1, ports.length);
  return ports.map((port, i) => ({ ...port, cx: left + offset, cy: top + pitch * (i + 0.5) }));
}

function placeChipPorts(ports: PortInfo[], cx: number, top: number, rows: number): PlacedPort[] {
  const shift = (rows - ports.length) / 2;
  return ports.map((port, i) => ({ ...port, cx, cy: top + HEADER + 3 + PORT_PITCH * (i + 0.5 + shift) }));
}

function portRows(node: GraphNode): number {
  return Math.max(1, node.inputs.length, node.outputs.length);
}

function placeNode(node: GraphNode, left: number, top: number): PlacedNode {
  const rows = portRows(node);
  return {
    id: node.id,
    role: node.role,
    kind: node.kind,
    title: node.title,
    subtitle: node.subtitle,
    path: node.path,
    left,
    top,
    width: node.width,
    height: node.height,
    inputs: placePorts(node.inputs, left, top, node.height, 0, node.role, rows),
    outputs: placePorts(node.outputs, left, top, node.height, node.width, node.role, rows),
  };
}

function columnLefts(columns: GraphNode[][]): number[] {
  const lefts: number[] = [];
  const gap = columns.length > 8 ? COLUMN_GAP * 0.75 : COLUMN_GAP;
  let cursor = MARGIN;
  for (const column of columns) {
    lefts.push(cursor);
    const widest = Math.max(0, ...column.map((node) => node.width));
    cursor += widest + gap;
  }
  return lefts;
}

function packColumn(column: GraphNode[], desired: number[]): number[] {
  const tops: number[] = [];
  let floor = -Infinity;
  column.forEach((node, i) => {
    const top = Math.max(desired[i], floor);
    tops.push(top);
    floor = top + node.height + ROW_GAP;
  });
  const overshoot = tops.length > 0 ? tops.reduce((sum, top, i) => sum + top - desired[i], 0) / tops.length : 0;
  return tops.map((top) => top - overshoot / 2);
}

function stackedTops(column: GraphNode[]): number[] {
  const total = column.reduce((sum, node) => sum + node.height, 0) + ROW_GAP * Math.max(0, column.length - 1);
  let cursor = -total / 2;
  return column.map((node) => {
    const top = cursor;
    cursor += node.height + ROW_GAP;
    return top;
  });
}

function portOffset(node: GraphNode, ports: PortInfo[], name: string): number {
  const placed = placePorts(ports, 0, 0, node.height, 0, node.role, portRows(node));
  return (placed.find((port) => port.name === name) ?? placed[0])?.cy ?? node.height / 2;
}

function desiredTops(column: GraphNode[], incoming: Map<string, GraphEdge[]>, byId: Map<string, GraphNode>, tops: Map<string, number>, fallback: number[]): number[] {
  return column.map((node, i) => {
    const targets = (incoming.get(node.id) ?? []).flatMap((edge) => {
      const source = byId.get(edge.from);
      const sourceTop = tops.get(edge.from);
      if (!source || sourceTop === undefined) return [];
      const sourceY = sourceTop + portOffset(source, source.outputs, edge.fromPort);
      return [sourceY - portOffset(node, node.inputs, edge.toPort)];
    });
    if (targets.length === 0) return fallback[i];
    return targets.reduce((sum, value) => sum + value, 0) / targets.length;
  });
}

function verticalPositions(columns: GraphNode[][], edges: GraphEdge[]): Map<string, number> {
  const incoming = groupBy(edges, (edge) => edge.to);
  const byId = new Map(columns.flat().map((node) => [node.id, node]));
  const tops = new Map<string, number>();
  for (const column of columns) {
    const packed = packColumn(column, desiredTops(column, incoming, byId, tops, stackedTops(column)));
    column.forEach((node, i) => tops.set(node.id, packed[i]));
  }
  const minTop = Math.min(0, ...tops.values());
  return new Map([...tops].map(([id, top]) => [id, top - minTop + MARGIN]));
}

export function wirePath(start: { cx: number; cy: number }, end: { cx: number; cy: number }, floor: number): string {
  if (end.cx > start.cx + 10) {
    const bend = Math.max(36, (end.cx - start.cx) * 0.5);
    return `M${start.cx},${start.cy} C${start.cx + bend},${start.cy} ${end.cx - bend},${end.cy} ${end.cx},${end.cy}`;
  }
  const reach = 46;
  return [
    `M${start.cx},${start.cy}`,
    `C${start.cx + reach},${start.cy} ${start.cx + reach},${floor} ${start.cx},${floor}`,
    `L${end.cx},${floor}`,
    `C${end.cx - reach},${floor} ${end.cx - reach},${end.cy} ${end.cx},${end.cy}`,
  ].join(' ');
}

export function findPort(ports: PlacedPort[], name: string): PlacedPort | undefined {
  return ports.find((port) => port.name === name) ?? ports[0];
}

function routeWires(edges: GraphEdge[], placed: Map<string, PlacedNode>): PlacedWire[] {
  const seenSources = new Set<string>();
  const channel = Math.max(0, ...[...placed.values()].map((node) => node.top + node.height)) + 28;
  let backCount = 0;
  return edges.flatMap((edge) => {
    const source = placed.get(edge.from);
    const target = placed.get(edge.to);
    const start = source && findPort(source.outputs, edge.fromPort);
    const end = target && findPort(target.inputs, edge.toPort);
    if (!source || !target || !start || !end) return [];
    const back = end.cx <= start.cx + 10;
    const floor = channel + (back ? backCount++ % 12 : 0) * 7;
    const sourceKey = `${edge.from}.${edge.fromPort}`;
    const showValue = !seenSources.has(sourceKey);
    seenSources.add(sourceKey);
    return [{ index: edge.index, from: edge.from, fromPort: edge.fromPort, to: edge.to, toPort: edge.toPort, floor, d: wirePath(start, end, floor), start, end, width: edge.width, back, showValue }];
  });
}

function bounds(nodes: PlacedNode[], wires: PlacedWire[]): Layout {
  const backWires = Math.min(12, wires.filter((wire) => wire.back).length);
  const width = Math.max(0, ...nodes.map((node) => node.left + node.width)) + MARGIN;
  const height = Math.max(0, ...nodes.map((node) => node.top + node.height)) + MARGIN + (backWires > 0 ? 28 + backWires * 7 : 0);
  return { nodes, wires, width, height };
}

export function layoutView(view: SchematicView, terminalScale = 1): Layout {
  const graphNodes = [...terminalNodes(view, terminalScale), ...view.nodes.map(toGraphNode)];
  const edges = toGraphEdges(view.edges, new Set(graphNodes.map((node) => node.id)));
  const back = findBackEdges(graphNodes, edges);
  const forward = edges.filter((edge) => !back.has(edge.index));
  const columns = orderColumns(bucketByLayer(graphNodes, assignLayers(graphNodes, forward)), forward);
  const lefts = columnLefts(columns);
  const tops = verticalPositions(columns, forward);
  const placed = new Map<string, PlacedNode>();
  columns.forEach((column, layer) =>
    column.forEach((node) => placed.set(node.id, placeNode(node, lefts[layer], tops.get(node.id) ?? 0))),
  );
  const nodes = [...placed.values()];
  return bounds(nodes, routeWires(edges, placed));
}
