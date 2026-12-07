export type EditResult = { ok: true; source: string } | { ok: false; error: string };

export type ConnectTarget = { kind: 'output'; name: string } | { kind: 'arg'; name: string; index: number };

interface ChipBlock {
  lines: string[];
  header: number;
  last: number;
  indent: string;
}

const HEADER = /^(\s*chip\s+\w+(?:\[[^\]]*\])?\()([^)]*)(\)\s*->\s*)(\([^)]*\)|[^:]+?)(\s*:.*)$/;
const SIMPLE = /^[\w.]+(\[[^\]]*\])?$/;

export const GATE_CALLEES: Record<string, { label: string; args: number }> = {
  and_: { label: 'AND', args: 2 },
  or_: { label: 'OR', args: 2 },
  xor: { label: 'XOR', args: 2 },
  nand: { label: 'NAND', args: 2 },
  nor: { label: 'NOR', args: 2 },
  xnor: { label: 'XNOR', args: 2 },
  not_: { label: 'NOT', args: 1 },
};

function findBlock(source: string, chip: string): ChipBlock | null {
  const lines = source.split('\n');
  const header = lines.findIndex((line) => new RegExp(`^\\s*chip\\s+${chip}\\b`).test(line));
  if (header < 0) return null;
  let last = header;
  for (let i = header + 1; i < lines.length; i++) {
    if (lines[i].trim() === '') continue;
    if (!/^\s/.test(lines[i])) break;
    last = i;
  }
  const indent = /^\s+/.exec(lines[header + 1] ?? '')?.[0] ?? '    ';
  return { lines, header, last, indent: last > header ? indent : '    ' };
}

function namesIn(block: ChipBlock): Set<string> {
  const text = block.lines.slice(block.header, block.last + 1).join('\n');
  return new Set(text.match(/[A-Za-z_]\w*/g) ?? []);
}

function uniqueName(block: ChipBlock, base: string): string {
  const taken = namesIn(block);
  for (let i = 1; ; i++) {
    if (!taken.has(`${base}${i}`)) return `${base}${i}`;
  }
}

function splitArgs(text: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of text) {
    if ('([{'.includes(char)) depth++;
    if (')]}'.includes(char)) depth--;
    if (char === ',' && depth === 0) {
      args.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim() !== '') args.push(current.trim());
  return args;
}

function withLines(lines: string[]): EditResult {
  return { ok: true, source: lines.join('\n') };
}

function editHeader(block: ChipBlock, change: (inputs: string, outputs: string) => [string, string]): string[] | null {
  const match = HEADER.exec(block.lines[block.header]);
  if (!match) return null;
  const [inputs, outputs] = change(match[2].trim(), match[4].trim());
  const lines = [...block.lines];
  lines[block.header] = `${match[1]}${inputs}${match[3]}${outputs}${match[5]}`;
  return lines;
}

function insertAfterBody(block: ChipBlock, lines: string[], text: string): string[] {
  return [...lines.slice(0, block.last + 1), `${block.indent}${text}`, ...lines.slice(block.last + 1)];
}

function closingParen(line: string, open: number): number {
  let depth = 0;
  for (let i = open; i < line.length; i++) {
    if (line[i] === '(') depth++;
    if (line[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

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
  return `${match[1]}${match[2]}, _${line.slice(match[1].length + match[2].length)}`;
}

function updateCallers(lines: string[], header: number, update: (line: string) => string): string[] {
  return lines.map((line, i) => (i === header || /^\s*#/.test(line) ? line : update(line)));
}

export function addInput(source: string, chip: string): EditResult {
  const block = findBlock(source, chip);
  if (!block) return { ok: false, error: `chip ${chip} not found` };
  const name = uniqueName(block, 'in');
  const lines = editHeader(block, (inputs, outputs) => [inputs ? `${inputs}, ${name}` : name, outputs]);
  if (!lines) return { ok: false, error: 'the chip header is too complex to edit visually' };
  return withLines(updateCallers(lines, block.header, (line) => appendArgument(line, chip, `${name}=0`)));
}

export function addOutput(source: string, chip: string): EditResult {
  const block = findBlock(source, chip);
  if (!block) return { ok: false, error: `chip ${chip} not found` };
  const name = uniqueName(block, 'out');
  const unwrap = (outputs: string) => (outputs.startsWith('(') ? outputs.slice(1, -1).trim() : outputs);
  let hadOneOutput = false;
  const lines = editHeader(block, (inputs, outputs) => {
    hadOneOutput = splitArgs(unwrap(outputs)).length === 1;
    return [inputs, `(${[unwrap(outputs), name].filter(Boolean).join(', ')})`];
  });
  if (!lines) return { ok: false, error: 'the chip header is too complex to edit visually' };
  const callers = updateCallers(lines, block.header, (line) => extendUnpacking(line, chip, hadOneOutput));
  return withLines(insertAfterBody(block, callers, `${name} = 0`));
}

export function addPart(source: string, chip: string, callee: string, argCount: number): EditResult {
  const block = findBlock(source, chip);
  if (!block) return { ok: false, error: `chip ${chip} not found` };
  const base = callee.replace(/_$/, '').replace(/^[A-Z]/, (letter) => letter.toLowerCase());
  const name = uniqueName(block, base);
  const args = Array.from({ length: Math.max(1, argCount) }, () => '0').join(', ');
  return withLines(insertAfterBody(block, block.lines, `${name} = ${callee}(${args})`));
}

function assignmentLine(block: ChipBlock, name: string): number {
  const pattern = new RegExp(`^\\s+${name}\\s*=(?!=)`);
  for (let i = block.header + 1; i <= block.last; i++) {
    if (pattern.test(block.lines[i])) return i;
  }
  return -1;
}

function rewireArg(rhs: string, index: number, from: string): string | null {
  const call = /^([\w.]+(?:\[[^\]]*\])?)\((.*)\)$/.exec(rhs);
  if (call) {
    const args = splitArgs(call[2]);
    if (index >= args.length) return null;
    const keyword = /^(\w+\s*=\s*)(?!=)/.exec(args[index])?.[1] ?? '';
    args[index] = keyword + from;
    return `${call[1]}(${args.join(', ')})`;
  }
  const binary = /^(\S+)\s*([&|^])\s*(\S+)$/.exec(rhs);
  if (binary && SIMPLE.test(binary[1]) && SIMPLE.test(binary[3]) && index < 2) {
    return index === 0 ? `${from} ${binary[2]} ${binary[3]}` : `${binary[1]} ${binary[2]} ${from}`;
  }
  const unary = /^~\s*(\S+)$/.exec(rhs);
  if (unary && SIMPLE.test(unary[1]) && index === 0) return `~${from}`;
  return null;
}

function referencedNames(line: string): string[] {
  const rhs = line.replace(/^\s*[^=]+=(?!=)/, '').replace(/#.*$/, '');
  return rhs.match(/[A-Za-z_]\w*/g) ?? [];
}

function hoistSource(block: ChipBlock, lines: string[], from: string, target: number): string[] {
  const moved = { ...block, lines };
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

export function connect(source: string, chip: string, from: string, target: ConnectTarget): EditResult {
  const block = findBlock(source, chip);
  if (!block) return { ok: false, error: `chip ${chip} not found` };
  if (!namesIn(block).has(from.split('.')[0])) return { ok: false, error: `'${from}' is not a named signal of ${chip}` };
  const line = assignmentLine(block, target.name);
  if (line < 0) return { ok: false, error: `'${target.name}' is not assigned with a simple 'name = …' line` };
  const [, indent, rest] = /^(\s+)(.*)$/.exec(block.lines[line]) ?? ['', block.indent, ''];
  const rhs = rest.replace(/^\w+\s*=\s*/, '').replace(/\s*#.*$/, '').trim();
  const next = target.kind === 'output' ? from : rewireArg(rhs, target.index, from);
  if (next === null) return { ok: false, error: `can't rewire '${rhs}' visually; edit that line in the code` };
  const lines = [...block.lines];
  lines[line] = `${indent}${target.name} = ${next}`;
  return withLines(hoistSource(block, lines, from, line));
}
