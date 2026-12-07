import {
  assignmentLine,
  blockAt,
  closingParen,
  editHeader,
  failure,
  findBlock,
  headerPorts,
  splitArgs,
  splitAssignment,
  uniqueName,
  updateCallers,
  withLines,
  type ChipBlock,
  type EditResult,
} from './source';
import { OPEN, gateBase, normalize, parseGate, replaceName } from './expr';

export type RemoveTarget = { kind: 'input' | 'output' | 'part'; name: string };

function portName(port: string): string {
  return port.replace(/\[.*$/, '').trim();
}

function openReferences(lines: string[], header: number, name: string): string[] {
  const block = blockAt(lines, header);
  return lines.map((line, i) => {
    if (i <= block.header || i > block.last) return line;
    const parts = splitAssignment(line);
    if (!parts) return line;
    const rhs = replaceName(parts.rhs, name, OPEN);
    return rhs === parts.rhs ? line : `${parts.indent}${parts.target} = ${normalize(rhs)}`;
  });
}

function removeArgument(line: string, chip: string, name: string, index: number): string {
  const pattern = new RegExp(`\\b${chip}\\s*\\(`, 'g');
  let result = line;
  for (const match of [...line.matchAll(pattern)].reverse()) {
    const open = (match.index ?? 0) + match[0].length - 1;
    const close = closingParen(result, open);
    if (close < 0) continue;
    const args = splitArgs(result.slice(open + 1, close));
    const keyword = args.findIndex((arg) => new RegExp(`^${name}\\s*=(?!=)`).test(arg));
    const positional = args.filter((arg) => !/^\w+\s*=(?!=)/.test(arg)).length;
    const drop = keyword >= 0 ? keyword : index < positional ? index : -1;
    if (drop < 0) continue;
    result = `${result.slice(0, open + 1)}${args.filter((_, i) => i !== drop).join(', ')}${result.slice(close)}`;
  }
  return result;
}

function shrinkUnpacking(line: string, chip: string, count: number, index: number): string {
  const match = new RegExp(`^(\\s+)(.+?)(\\s*=\\s*${chip}\\s*\\()`).exec(line);
  const targets = match ? splitArgs(match[2]) : [];
  if (!match || targets.length !== count) return line;
  return `${match[1]}${targets.filter((_, i) => i !== index).join(', ')}${line.slice(match[1].length + match[2].length)}`;
}

function removeInput(block: ChipBlock, chip: string, name: string): EditResult {
  const index = headerPorts(block)?.inputs.indexOf(name) ?? -1;
  const lines = editHeader(block, (inputs, outputs) => [inputs.filter((port) => portName(port) !== name), outputs]);
  if (!lines || index < 0) return failure(`can't find input '${name}' in the header`);
  const callers = updateCallers(lines, block.header, (line) => removeArgument(line, chip, name, index));
  return withLines(openReferences(callers, block.header, name));
}

function removeOutput(block: ChipBlock, chip: string, name: string): EditResult {
  const outputs = headerPorts(block)?.outputs ?? [];
  const index = outputs.indexOf(name);
  if (outputs.length <= 1) return failure('a chip needs at least one output');
  const header = editHeader(block, (inputs, ports) => [inputs, ports.filter((port) => portName(port) !== name)]);
  if (!header || index < 0) return failure(`can't find output '${name}' in the header`);
  const lines = updateCallers(header, block.header, (line) => shrinkUnpacking(line, chip, outputs.length, index));
  const line = assignmentLine(blockAt(lines, block.header), name);
  const parts = line < 0 ? null : splitAssignment(lines[line]);
  const gate = parts ? parseGate(parts.rhs) : null;
  if (parts && gate) lines[line] = `${parts.indent}${uniqueName(blockAt(lines, block.header), gateBase(gate))} = ${parts.rhs}`;
  const kept = gate || line < 0 ? lines : [...lines.slice(0, line), ...lines.slice(line + 1)];
  return withLines(openReferences(kept, block.header, name));
}

function removePart(block: ChipBlock, name: string): EditResult {
  const line = assignmentLine(block, name);
  const parts = line < 0 ? null : splitAssignment(block.lines[line]);
  if (!parts) return failure(`'${name}' is not defined by a simple 'name = …' line`);
  if (headerPorts(block)?.outputs.includes(name)) {
    const lines = [...block.lines];
    lines[line] = `${parts.indent}${name} = ${OPEN}`;
    return withLines(lines);
  }
  const lines = [...block.lines.slice(0, line), ...block.lines.slice(line + 1)];
  return withLines(openReferences(lines, block.header, name));
}

export function remove(source: string, chip: string, target: RemoveTarget): EditResult {
  const block = findBlock(source, chip);
  if (!block) return failure(`chip ${chip} not found`);
  if (target.kind === 'input') return removeInput(block, chip, target.name);
  if (target.kind === 'output') return removeOutput(block, chip, target.name);
  return removePart(block, target.name);
}
