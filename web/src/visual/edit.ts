import {
  assignmentLine,
  blockAt,
  chipNames,
  editHeader,
  failure,
  findBlock,
  headerPorts,
  insertAfterBody,
  namesIn,
  referencedNames,
  closingParen,
  splitArgs,
  splitAssignment,
  uniqueName,
  updateCallers,
  usesOf,
  withLines,
  type ChipBlock,
  type EditResult,
} from './source.ts';
import { OPEN, formatGate, gateBase, parseGate } from './expr.ts';

export type { EditResult } from './source.ts';

export type ConnectTarget = { kind: 'output'; name: string } | { kind: 'arg'; name: string; index: number };

export const GATE_CALLEES: Record<string, { label: string; args: number }> = {
  and_: { label: 'AND', args: 2 },
  or_: { label: 'OR', args: 2 },
  xor: { label: 'XOR', args: 2 },
  nand: { label: 'NAND', args: 2 },
  nor: { label: 'NOR', args: 2 },
  xnor: { label: 'XNOR', args: 2 },
  not_: { label: 'NOT', args: 1 },
};

function appendArgument(line: string, chip: string, argument: string): string {
  const pattern = new RegExp(`\\b${chip}\\s*\\(`, 'g');
  let result = line;
  for (const match of [...line.matchAll(pattern)].reverse()) {
    const open = (match.index ?? 0) + match[0].length - 1;
    const close = closingParen(result, open);
    if (close < 0) continue;
    const empty = result.slice(open + 1, close).trim() === '';
    result = `${result.slice(0, close)}${empty ? '' : ', '}${argument}${result.slice(close)}`;
  }
  return result;
}

function extendUnpacking(line: string, chip: string, hadOneOutput: boolean): string {
  const match = new RegExp(`^(\\s+)(.+?)(\\s*=\\s*${chip}\\s*\\()`).exec(line);
  if (!match) return line;
  const tuple = splitArgs(match[2]).length > 1;
  if (!tuple && !hadOneOutput) return line;
  return `${match[1]}${match[2]}, ${OPEN}${line.slice(match[1].length + match[2].length)}`;
}

export function addInput(source: string, chip: string, width = 1): EditResult {
  const block = findBlock(source, chip);
  if (!block) return failure(`chip ${chip} not found`);
  const name = uniqueName(block, 'in');
  const lines = editHeader(block, (inputs, outputs) => [[...inputs, portText(name, width)], outputs]);
  if (!lines) return failure('the chip header is too complex to edit visually');
  return withLines(updateCallers(lines, block.header, (line) => appendArgument(line, chip, `${name}=${OPEN}`)));
}

export function addOutput(source: string, chip: string, width = 1): EditResult {
  const block = findBlock(source, chip);
  if (!block) return failure(`chip ${chip} not found`);
  const name = uniqueName(block, 'out');
  const hadOneOutput = headerPorts(block)?.outputs.length === 1;
  const lines = editHeader(block, (inputs, outputs) => [inputs, [...outputs, portText(name, width)]]);
  if (!lines) return failure('the chip header is too complex to edit visually');
  const callers = updateCallers(lines, block.header, (line) => extendUnpacking(line, chip, hadOneOutput));
  return withLines(insertAfterBody(block, callers, `${name} = ${OPEN}`));
}

export function addPart(source: string, chip: string, callee: string, argCount: number): EditResult {
  const block = findBlock(source, chip);
  if (!block) return failure(`chip ${chip} not found`);
  const gate = { callee, args: Array.from({ length: Math.max(1, argCount) }, () => OPEN) };
  return withLines(insertAfterBody(block, block.lines, `${uniqueName(block, gateBase(gate))} = ${formatGate(gate)}`));
}

function portText(name: string, width: number): string {
  return width === 1 ? name : `${name}[${width}]`;
}

export type PortTarget = { kind: 'input' | 'output'; name: string };

export function setPortWidth(source: string, chip: string, port: PortTarget, width: number): EditResult {
  const block = findBlock(source, chip);
  if (!block) return failure(`chip ${chip} not found`);
  const resized = (ports: string[]) => ports.map((text) => (text.replace(/\[.*$/, '').trim() === port.name ? portText(port.name, width) : text));
  const lines = editHeader(block, (inputs, outputs) => (port.kind === 'input' ? [resized(inputs), outputs] : [inputs, resized(outputs)]));
  return lines ? withLines(lines) : failure('the chip header is too complex to edit visually');
}

export function blockName(typed: string): string {
  const name = typed.trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function addChip(source: string, typed: string): EditResult {
  const name = blockName(typed);
  if (!/^[A-Z][A-Za-z0-9_]*$/.test(name)) return failure('a block name starts with a letter and has only letters, digits and _');
  const taken = chipNames(source).some((other) => other.toLowerCase() === name.toLowerCase());
  if (taken) return failure(`a block named ${name} already exists`);
  const before = source.trim() === '' ? '' : `${source.trimEnd()}\n\n`;
  return { ok: true, source: `${before}chip ${name}(in1) -> out1:\n    out1 = ${OPEN}\n` };
}

export function addBlock(source: string, chip: string, typed: string): EditResult {
  const defined = addChip(source, typed);
  return defined.ok ? addPart(defined.source, chip, blockName(typed), 1) : defined;
}

function keepAsBlock(block: ChipBlock, lines: string[], at: number, expr: string): string[] {
  const gate = parseGate(expr);
  if (!gate) return lines;
  const name = uniqueName(blockAt(lines, block.header), gateBase(gate));
  return [...lines.slice(0, at), `${block.indent}${name} = ${expr}`, ...lines.slice(at)];
}

function hoistSource(block: ChipBlock, lines: string[], from: string, target: number): string[] {
  const moved = blockAt(lines, block.header);
  const source = assignmentLine(moved, from.split('.')[0]);
  if (source <= target) return lines;
  const ready = referencedNames(lines[source]).every((name) => {
    const defined = assignmentLine(moved, name);
    return defined < 0 || defined < target;
  });
  if (!ready) return lines;
  const without = [...lines.slice(0, source), ...lines.slice(source + 1)];
  return [...without.slice(0, target), lines[source], ...without.slice(target)];
}

function inlineIntoOutput(block: ChipBlock, lines: string[], output: number, from: string): string[] | null {
  const scope = blockAt(lines, block.header);
  const ports = headerPorts(scope);
  if (!ports || ports.inputs.includes(from) || ports.outputs.includes(from) || !/^\w+$/.test(from)) return null;
  const definition = assignmentLine(scope, from);
  if (definition < 0 || usesOf(scope, from, definition).length !== 1) return null;
  const parts = splitAssignment(lines[definition]);
  const target = splitAssignment(lines[output]);
  if (!parts || !target || parts.target.trim() !== from) return null;
  const merged = `${target.indent}${target.target} = ${parts.rhs}`;
  const result = [...lines];
  result[definition] = merged;
  result.splice(output, 1);
  return result;
}

function rewired(rhs: string, target: ConnectTarget, from: string): { rhs: string; detached: string | null } | null {
  if (target.kind === 'output') return { rhs: from, detached: parseGate(rhs) ? rhs : null };
  const gate = parseGate(rhs);
  if (!gate || target.index >= gate.args.length) return null;
  const old = gate.args[target.index];
  const keyword = /^(\w+\s*=\s*)(?!=)/.exec(old)?.[1] ?? '';
  const args = gate.args.map((arg, i) => (i === target.index ? keyword + from : arg));
  const value = old.slice(keyword.length);
  return { rhs: formatGate({ callee: gate.callee, args }), detached: parseGate(value) ? value : null };
}

function isDeclared(block: ChipBlock, name: string): boolean {
  const pattern = new RegExp(`^\\s+${name}\\s*:`);
  return block.lines.slice(block.header + 1, block.last + 1).some((line) => pattern.test(line));
}

function declareLoop(block: ChipBlock, lines: string[], from: string, target: string, width: number): string[] {
  const scope = blockAt(lines, block.header);
  const [name, port] = from.split('.');
  const definition = assignmentLine(scope, name);
  const use = assignmentLine(scope, target);
  const isOutput = headerPorts(scope)?.outputs.includes(name) ?? false;
  if (definition < 0 || use < 0 || definition < use || isOutput || isDeclared(scope, name)) return lines;
  const type = width === 1 ? 'Wire' : `Wire[${width}]`;
  const wire = port ? uniqueName(scope, port) : name;
  const used = lines.map((line, i) => (port && i === use ? line.replace(new RegExp(`\\b${name}\\.${port}\\b`, 'g'), wire) : line));
  const alias = port ? [`${block.indent}${wire} = ${from}`] : [];
  return [...used.slice(0, block.header + 1), `${block.indent}${wire}: ${type}`, ...used.slice(block.header + 1, definition + 1), ...alias, ...used.slice(definition + 1)];
}

export function connect(source: string, chip: string, from: string, target: ConnectTarget, width = 1): EditResult {
  const block = findBlock(source, chip);
  if (!block) return failure(`chip ${chip} not found`);
  if (/^[\w.]+$/.test(from) && !namesIn(block).has(from.split('.')[0])) return failure(`'${from}' is not a named signal of ${chip}`);
  const line = assignmentLine(block, target.name);
  const parts = line < 0 ? null : splitAssignment(block.lines[line]);
  if (!parts) return failure(`'${target.name}' is not assigned with a simple 'name = …' line`);
  const next = rewired(parts.rhs, target, from);
  if (!next) return failure(`can't rewire '${parts.rhs}' visually; edit that line in the code`);
  let lines = [...block.lines];
  lines[line] = `${parts.indent}${parts.target} = ${next.rhs}`;
  let at = line;
  if (next.detached) {
    lines = keepAsBlock(block, lines, line, next.detached);
    at = line + 1;
  }
  const inlined = target.kind === 'output' ? inlineIntoOutput(block, lines, at, from) : null;
  return withLines(inlined ?? declareLoop(block, hoistSource(block, lines, from, at), from, target.name, width));
}

interface Detached {
  lines: string[];
  line: number;
  value: string;
  gate: string | null;
}

function detach(block: ChipBlock, target: ConnectTarget): Detached | null {
  const line = assignmentLine(block, target.name);
  const parts = line < 0 ? null : splitAssignment(block.lines[line]);
  const gate = parts ? parseGate(parts.rhs) : null;
  const current = target.kind === 'output' ? parts?.rhs : gate?.args[target.index]?.replace(/^\w+\s*=\s*(?!=)/, '');
  const next = parts ? rewired(parts.rhs, target, OPEN) : null;
  if (!parts || !next || current === undefined) return null;
  const lines = [...block.lines];
  lines[line] = `${parts.indent}${parts.target} = ${next.rhs}`;
  return { lines, line, value: current, gate: next.detached };
}

export function disconnect(source: string, chip: string, target: ConnectTarget): EditResult {
  const block = findBlock(source, chip);
  const detached = block ? detach(block, target) : null;
  if (!block || !detached) return failure(`can't disconnect '${target.name}' visually; edit that line in the code`);
  if (!detached.gate) return withLines(detached.lines);
  return withLines(keepAsBlock(block, detached.lines, detached.line, detached.gate));
}

export function moveConnection(source: string, chip: string, from: ConnectTarget, to: ConnectTarget, width = 1): EditResult {
  const block = findBlock(source, chip);
  const detached = block ? detach(block, from) : null;
  if (!block || !detached) return failure(`can't move the connection into '${from.name}' visually`);
  if (detached.value === OPEN) return failure('nothing is connected there');
  return connect(detached.lines.join('\n'), chip, detached.value, to, width);
}
