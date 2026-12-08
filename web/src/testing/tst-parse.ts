import type { SourceMessage } from '../engine/types.ts';
import { parseNumber, type TestCase, type TestStep, type TestSuite } from './parse.ts';
import { scanStatements, type Statement } from './statements.ts';

export interface Column {
  name: string;
  format: string;
}

interface CmpRow {
  cells: string[];
  line: number;
}

type Command = { kind: 'stmt'; text: string; line: number } | { kind: 'repeat'; count: number; line: number; body: Command[] };

interface Walk {
  suite: TestSuite;
  titles: Statement[];
  lastLoad: number;
  columns: Column[];
  rows: CmpRow[];
  rowIndex: number;
  fromCompare: Set<TestStep>;
}

const TITLE = /^\/\/\s*test\s+"([^"]*)"/;
const PHDL_NOTE = /^\/\/\s*phdl:\s*(.+)$/;
const COLUMN = /^([^%\s]+)(?:%([BDXS])[\d.]*)?$/i;

function failure(line: number, msg: string): SourceMessage {
  return { line, col: 1, msg };
}

export function parseN2tValue(text: string): bigint | null {
  const match = /^%([BXD])(.+)$/i.exec(text.trim());
  if (!match) return /^-?\d+$/.test(text.trim()) ? BigInt(text.trim()) : null;
  return parseCell(match[2], match[1]);
}

export function parseCell(text: string, format: string): bigint | null {
  const clean = text.trim().replace(/_/g, '');
  const upper = format.toUpperCase();
  if (upper === 'D') return /^-?\d+$/.test(clean) ? BigInt(clean) : null;
  if (upper === 'X') return /^[0-9a-f]+$/i.test(clean) ? BigInt(`0x${clean}`) : null;
  return /^[01]+$/.test(clean) ? BigInt(`0b${clean}`) : null;
}

function cmpRows(cmp: string): CmpRow[] {
  return cmp.split('\n').flatMap((raw, index) => {
    const text = raw.trim();
    if (!text.startsWith('|')) return [];
    return [{ cells: text.replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim()), line: index + 1 }];
  });
}

function withNotes(statements: Statement[], comments: Statement[]): Statement[] {
  const notes = comments.flatMap((comment) => {
    const match = PHDL_NOTE.exec(comment.text);
    return match ? [{ text: `phdl: ${match[1].trim()}`, line: comment.line }] : [];
  });
  return [...statements, ...notes].sort((left, right) => left.line - right.line);
}

function buildCommands(statements: Statement[], errors: SourceMessage[]): Command[] {
  const root: Command[] = [];
  const stack: Command[][] = [root];
  statements.forEach((statement, i) => {
    const repeat = /^repeat(?:\s+(\d+))?$/.exec(statement.text);
    const body = stack[stack.length - 1];
    if (repeat && statements[i + 1]?.text === '{') {
      if (!repeat[1]) errors.push(failure(statement.line, "give 'repeat' a count, e.g. 'repeat 4 {'"));
      const command: Command = { kind: 'repeat', count: Number(repeat[1] ?? 0), line: statement.line, body: [] };
      body.push(command);
      stack.push(command.body);
    } else if (statement.text === '}') {
      if (stack.length > 1) stack.pop();
      else errors.push(failure(statement.line, "unmatched '}'"));
    } else if (statement.text !== '{') {
      body.push({ kind: 'stmt', text: statement.text.replace(/\s+/g, ' '), line: statement.line });
    }
  });
  return root;
}

function titleFor(walk: Walk, line: number): string | null {
  const candidates = walk.titles.filter((title) => title.line < line && title.line > walk.lastLoad);
  return candidates.length > 0 ? TITLE.exec(candidates[candidates.length - 1].text)?.[1] ?? null : null;
}

function startCase_inplace(walk: Walk, target: string, line: number): void {
  const chip = target.replace(/\.hdl$/i, '').replace(/^.*\//, '');
  walk.suite.tests.push({ chip, title: titleFor(walk, line) ?? chip, line, steps: [] });
  walk.lastLoad = line;
  walk.columns = [];
}

function setColumns_inplace(walk: Walk, spec: string, line: number, test: TestCase): void {
  walk.columns = spec.split(' ').filter(Boolean).flatMap((part) => {
    const match = COLUMN.exec(part);
    if (!match) walk.suite.errors.push(failure(line, `can't read output column '${part}'`));
    return match ? [{ name: match[1], format: (match[2] ?? 'B').toUpperCase() }] : [];
  });
  const names = walk.columns.map((column) => column.name.toLowerCase()).join('|');
  const header = walk.rows.findIndex((row, i) => i >= walk.rowIndex && row.cells.map((cell) => cell.toLowerCase()).join('|') === names);
  if (header === -1) {
    walk.suite.compareErrors?.push(failure(1, `no header row '| ${walk.columns.map((column) => column.name).join(' | ')} |' for test '${test.title}'`));
    walk.rowIndex = walk.rows.length;
    return;
  }
  test.compareLine = walk.rows[header].line;
  walk.rowIndex = header + 1;
}

function output_inplace(walk: Walk, line: number, test: TestCase): void {
  const row = walk.rows[walk.rowIndex];
  if (!row) {
    walk.suite.errors.push(failure(line, 'the compare file has no row left for this output'));
    return;
  }
  walk.rowIndex++;
  walk.columns.forEach((column, i) => {
    const cell = row.cells[i] ?? '*';
    if (cell === '*' || column.format === 'S') return;
    const value = parseCell(cell, column.format);
    if (value === null) {
      walk.suite.compareErrors?.push(failure(row.line, `can't read '${cell}' in column ${column.name}`));
      return;
    }
    const step: TestStep = { kind: 'assert', line, name: column.name, equal: true, value, compareLine: row.line };
    walk.fromCompare.add(step);
    test.steps.push(step);
  });
}

function setStep(text: string, line: number): TestStep | SourceMessage {
  const match = /^set (\S+) (\S+)$/.exec(text);
  const value = match ? parseN2tValue(match[2]) : null;
  if (!match || value === null) return failure(line, `can't read '${text}'; write 'set name value'`);
  return { kind: 'set', line, name: match[1], value };
}

function noteStep(text: string, line: number): TestStep | SourceMessage {
  const match = /^assert (\w+) (==|!=) (\S+)$/.exec(text);
  const value = match ? parseNumber(match[3]) : null;
  if (!match || value === null) return failure(line, `can't read the phdl note '${text}'`);
  return { kind: 'assert', line, name: match[1], equal: match[2] === '==', value };
}

const IGNORED = new Set(['eval', 'tick', 'output-file', 'compare-to', 'echo', 'clear-echo', 'breakpoint', 'clear-breakpoints']);

function pushStep_inplace(walk: Walk, test: TestCase, step: TestStep | SourceMessage): void {
  if ('kind' in step) test.steps.push(step);
  else walk.suite.errors.push(step);
}

function command_inplace(walk: Walk, text: string, line: number): void {
  const word = text.split(' ')[0];
  if (word === 'load') return startCase_inplace(walk, text.slice(5).trim(), line);
  const test = walk.suite.tests.at(-1);
  if (IGNORED.has(word)) return;
  if (!test) return void walk.suite.errors.push(failure(line, "start a test case with 'load Chip.hdl'"));
  if (word === 'output-list') return setColumns_inplace(walk, text.slice(12), line, test);
  if (word === 'output') return output_inplace(walk, line, test);
  if (word === 'tock') return pushStep_inplace(walk, test, { kind: 'step', line, count: 1 });
  if (word === 'reset') return pushStep_inplace(walk, test, { kind: 'reset', line });
  if (word === 'set') return pushStep_inplace(walk, test, setStep(text, line));
  if (word === 'phdl:') return pushStep_inplace(walk, test, noteStep(text.slice(6).trim(), line));
  walk.suite.errors.push(failure(line, `unknown command '${word}'`));
}

function run_inplace(walk: Walk, commands: Command[]): void {
  for (const command of commands) {
    if (command.kind === 'stmt') command_inplace(walk, command.text, command.line);
    else for (let i = 0; i < command.count; i++) run_inplace(walk, command.body);
  }
}

function tidied(test: TestCase, fromCompare: Set<TestStep>): TestCase {
  const setNames = new Set(test.steps.flatMap((step) => (step.kind === 'set' ? [step.name] : [])));
  const kept = test.steps.filter((step) => !(fromCompare.has(step) && step.kind === 'assert' && setNames.has(step.name)));
  const merged: TestStep[] = [];
  for (const step of kept) {
    const last = merged.at(-1);
    if (step.kind === 'step' && last?.kind === 'step' && last.line === step.line) merged[merged.length - 1] = { ...last, count: last.count + step.count };
    else merged.push(step);
  }
  return { ...test, steps: merged };
}

export function parseHdlTests(tst: string, cmp: string): TestSuite {
  const scanned = scanStatements(tst, { lineComment: '//', blockComments: true, separators: ',;', braces: true });
  const suite: TestSuite = { design: null, designLine: 1, tests: [], errors: [], compareErrors: [] };
  const commands = buildCommands(withNotes(scanned.statements, scanned.comments), suite.errors);
  const titles = scanned.comments.filter((comment) => TITLE.test(comment.text));
  const walk: Walk = { suite, titles, lastLoad: 0, columns: [], rows: cmpRows(cmp), rowIndex: 0, fromCompare: new Set() };
  run_inplace(walk, commands);
  return { ...suite, tests: suite.tests.map((test) => tidied(test, walk.fromCompare)) };
}
