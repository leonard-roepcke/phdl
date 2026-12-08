import type { ChipPort, CompileSuccess, PortInfo } from '../engine/types.ts';

export interface ChipPorts {
  inputs: PortInfo[];
  outputs: PortInfo[];
  clock: string | null;
}

export type PortTable = Map<string, ChipPorts>;

const CLOCK_NAMES = new Set(['clk', 'clock', 'sys_clk']);

export function isClockName(name: string): boolean {
  return CLOCK_NAMES.has(name.toLowerCase());
}

function concrete(ports: ChipPort[]): PortInfo[] {
  return ports.map((port) => ({ name: port.name, width: typeof port.width === 'number' ? port.width : 0 }));
}

export function portTable(design: CompileSuccess | null): PortTable {
  const table: PortTable = new Map();
  if (!design) return table;
  for (const chip of design.chips) {
    const inputs = concrete(chip.inputs);
    const clock = inputs.find((port) => port.width === 1 && isClockName(port.name))?.name ?? null;
    table.set(chip.name, { inputs: inputs.filter((port) => port.name !== clock), outputs: concrete(chip.outputs), clock });
  }
  table.set(design.top, { inputs: design.inputs, outputs: design.outputs, clock: design.clock ?? null });
  return table;
}

export function widthIn(ports: ChipPorts | undefined, name: string): number {
  const port = [...(ports?.inputs ?? []), ...(ports?.outputs ?? [])].find((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
  return port?.width ?? 0;
}

export function fitWidth(width: number, values: bigint[]): number {
  if (width > 0) return width;
  const bits = values.map((value) => (value < 0n ? 64 : value.toString(2).length));
  return Math.max(1, ...bits);
}

export function unsigned(value: bigint, width: number): bigint {
  if (value >= 0n) return value;
  return value & ((1n << BigInt(width > 0 ? width : 64)) - 1n);
}
