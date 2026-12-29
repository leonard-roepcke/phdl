export type EditResult = { ok: true; source: string } | { ok: false; error: string };

export interface ChipBlock {
  lines: string[];
  header: number;
  last: number;
  indent: string;
}

const HEADER = /^(\s*chip\s+\w+(?:\[[^\]]*\])?\()([^)]*)(\)\s*->\s*)(\([^)]*\)|[^:]+?)(\s*:.*)$/;

export function failure(error: string): EditResult {
  return { ok: false, error };
}

export function withLines(lines: string[]): EditResult {
  return { ok: true, source: lines.join('\n') };
}

export function blockAt(lines: string[], header: number): ChipBlock {
  let last = header;
  for (let i = header + 1; i < lines.length; i++) {
    if (lines[i].trim() === '') continue;
    if (!/^\s/.test(lines[i])) break;
    last = i;
  }
  const indent = /^\s+/.exec(lines[header + 1] ?? '')?.[0] ?? '    ';
  return { lines, header, last, indent: last > header ? indent : '    ' };
}

export function findBlock(source: string, chip: string): ChipBlock | null {
  const lines = source.split('\n');
  const header = lines.findIndex((line) => new RegExp(`^\\s*chip\\s+${chip}\\b`).test(line));
  return header < 0 ? null : blockAt(lines, header);
}

export function headerLines(lines: string[]): number[] {
  return lines.flatMap((line, i) => (/^\s*chip\s+\w+/.test(line) ? [i] : []));
}

export function chipNames(source: string): string[] {
  return [...source.matchAll(/^\s*chip\s+(\w+)/gm)].map((match) => match[1]);
}

export function namesIn(block: ChipBlock): Set<string> {
  const text = block.lines.slice(block.header, block.last + 1).join('\n');
  return new Set(text.match(/[A-Za-z_]\w*/g) ?? []);
}

export function uniqueName(block: ChipBlock, base: string): string {
  const taken = namesIn(block);
  for (let i = 1; ; i++) {
    if (!taken.has(`${base}${i}`)) return `${base}${i}`;
  }
}

export function splitArgs(text: string): string[] {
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

export function closingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    if (text[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

export function headerPorts(block: ChipBlock): { inputs: string[]; outputs: string[] } | null {
  const match = HEADER.exec(block.lines[block.header]);
  if (!match) return null;
  const portName = (port: string) => port.replace(/\[.*$/, '').trim();
  const outputs = match[4].trim().replace(/^\((.*)\)$/, '$1');
  return { inputs: splitArgs(match[2]).map(portName), outputs: splitArgs(outputs).map(portName) };
}

export function editHeader(block: ChipBlock, change: (inputs: string[], outputs: string[]) => [string[], string[]]): string[] | null {
  const match = HEADER.exec(block.lines[block.header]);
  if (!match) return null;
  const outputs = match[4].trim().replace(/^\((.*)\)$/, '$1');
  const [nextInputs, nextOutputs] = change(splitArgs(match[2]), splitArgs(outputs));
  const outputText = nextOutputs.length === 1 ? nextOutputs[0] : `(${nextOutputs.join(', ')})`;
  const lines = [...block.lines];
  lines[block.header] = `${match[1]}${nextInputs.join(', ')}${match[3]}${outputText}${match[5]}`;
  return lines;
}

export function insertAfterBody(block: ChipBlock, lines: string[], text: string): string[] {
  return [...lines.slice(0, block.last + 1), `${block.indent}${text}`, ...lines.slice(block.last + 1)];
}

export function assignmentLine(block: ChipBlock, name: string): number {
  const pattern = new RegExp(`^\\s+${name}\\s*=(?!=)`);
  for (let i = block.header + 1; i <= block.last; i++) {
    if (pattern.test(block.lines[i])) return i;
  }
  return -1;
}

export function splitAssignment(line: string): { indent: string; target: string; rhs: string } | null {
  const match = /^(\s+)([^=#]+?)\s*=(?!=)\s*(.*?)\s*(#.*)?$/.exec(line);
  return match ? { indent: match[1], target: match[2], rhs: match[3] } : null;
}

export function referencedNames(line: string): string[] {
  const rhs = splitAssignment(line)?.rhs ?? '';
  return rhs.match(/[A-Za-z_]\w*/g) ?? [];
}

export function usesOf(block: ChipBlock, name: string, except: number): number[] {
  const pattern = new RegExp(`\\b${name}\\b(?!\\s*=(?!=))`);
  const lines: number[] = [];
  for (let i = block.header + 1; i <= block.last; i++) {
    if (i !== except && pattern.test(block.lines[i].replace(/#.*$/, ''))) lines.push(i);
  }
  return lines;
}

function isSpareWire(lines: string[], at: number): boolean {
  const name = /^\s+(\w+)\s*:\s*Wire\b/.exec(lines[at])?.[1];
  const header = headerLines(lines).filter((line) => line < at).at(-1);
  if (!name || header === undefined) return false;
  const block = blockAt(lines, header);
  const definition = assignmentLine(block, name);
  return definition >= 0 && usesOf(block, name, at).every((line) => line > definition);
}

export function withoutSpareWires(source: string): string {
  const lines = source.split('\n');
  return lines.filter((_, at) => !isSpareWire(lines, at)).join('\n');
}

export function updateCallers(lines: string[], header: number, update: (line: string) => string): string[] {
  return lines.map((line, i) => (i === header || /^\s*#/.test(line) ? line : update(line)));
}

export function withoutChip(source: string, chip: string): string {
  const block = findBlock(source, chip);
  if (!block) return source;
  return [...block.lines.slice(0, block.header), ...block.lines.slice(block.last + 1)].join('\n').replace(/\n{3,}/g, '\n\n');
}
