import type { SourceMessage } from '../engine/types.ts';
import type { TestCase, TestStep, TestSuite } from './parse.ts';
import { isClockName } from './ports.ts';
import { lineAfter, scanStatements, type Statement } from './statements.ts';
import { plainName } from './vhdl-names.ts';

type Token = { kind: 'stmt'; text: string; line: number } | { kind: 'loop'; count: number; line: number } | { kind: 'end-loop'; line: number };
type Command = { kind: 'stmt'; text: string; line: number } | { kind: 'loop'; count: number; line: number; body: Command[] };

interface Walk {
  suite: TestSuite;
  titles: Statement[];
  lastEntity: number;
  portOf: Map<string, string>;
}

const TITLE = /^--\s*test\s+"([^"]*)"/;
const NOTE = /^--\s*phdl:\s*(.+)$/;
const PREFIX = /^(begin|process\s*(\([^)]*\))?(\s+is)?|architecture\s+\w+\s+of\s+\S+\s+is)\b\s*/i;
const LOOP = /^for\s+\w+\s+in\s+(\d+)\s+to\s+(\d+)\s+loop\b\s*/i;
const IGNORED = /^(end|library|use|signal|constant|wait)\b/i;
const NAME = String.raw`(\\[^\\]+\\|[A-Za-z]\w*)`;
const DUT = new RegExp(String.raw`^\w+\s*:\s*entity\s+work\.${NAME}\s+port\s+map\s*\(([\s\S]*)\)$`, 'i');
const ASSERT = new RegExp(String.raw`^assert\s+\(?\s*${NAME}\s*(=|\/=)\s*(.+?)\s*\)?(\s+report\b[\s\S]*)?$`, 'i');
const ASSIGN = new RegExp(String.raw`^${NAME}\s*<=\s*([\s\S]+)$`);

function failure(line: number, msg: string): SourceMessage {
  return { line, col: 1, msg };
}

export function parseVhdlLiteral(text: string): bigint | null {
  const clean = text.trim().replace(/_/g, '');
  const bit = /^'([01])'$/.exec(clean);
  if (bit) return BigInt(bit[1]);
  const hex = /^x"([0-9a-f]+)"$/i.exec(clean);
  if (hex) return BigInt(`0x${hex[1]}`);
  const binary = /^b?"([01]+)"$/i.exec(clean);
  if (binary) return BigInt(`0b${binary[1]}`);
  const others = /^\(\s*others\s*=>\s*'([01])'\s*\)$/i.exec(clean);
  if (others) return others[1] === '1' ? -1n : 0n;
  const converted = /^(?:std_logic_vector\s*\()?\s*to_unsigned\s*\(\s*(\d+)\s*,\s*\d+\s*\)\s*\)?$/i.exec(clean);
  if (converted) return BigInt(converted[1]);
  if (/^-?\d+$/.test(clean)) return BigInt(clean);
  return { true: 1n, false: 0n }[clean.toLowerCase() as 'true' | 'false'] ?? null;
}

function tokensOf(statement: Statement): Token[] {
  const tokens: Token[] = [];
  let text = statement.text;
  let offset = 0;
  for (let match = PREFIX.exec(text) ?? LOOP.exec(text); match; match = PREFIX.exec(text) ?? LOOP.exec(text)) {
    if (match[0] === '') break;
    if (LOOP.test(match[0])) tokens.push({ kind: 'loop', count: Number(match[2]) - Number(match[1]) + 1, line: lineAfter(statement.text, statement.line, offset) });
    offset += match[0].length;
    text = text.slice(match[0].length);
  }
  const line = lineAfter(statement.text, statement.line, offset);
  if (/^end\s+loop\b/i.test(text)) return [...tokens, { kind: 'end-loop', line }];
  return text.trim() === '' ? tokens : [...tokens, { kind: 'stmt', text: text.trim(), line }];
}

function buildCommands(tokens: Token[]): Command[] {
  const root: Command[] = [];
  const stack: Command[][] = [root];
  for (const token of tokens) {
    const body = stack[stack.length - 1];
    if (token.kind === 'loop') {
      const command: Command = { kind: 'loop', count: token.count, line: token.line, body: [] };
      body.push(command);
      stack.push(command.body);
    } else if (token.kind === 'end-loop') {
      if (stack.length > 1) stack.pop();
    } else {
      body.push(token);
    }
  }
  return root;
}

function titleFor(walk: Walk, line: number): string | null {
  const candidates = walk.titles.filter((title) => title.line < line && title.line > walk.lastEntity);
  return candidates.length > 0 ? TITLE.exec(candidates[candidates.length - 1].text)?.[1] ?? null : null;
}

function bindDut_inplace(walk: Walk, test: TestCase | undefined, match: RegExpExecArray, line: number): void {
  if (!test) return void walk.suite.errors.push(failure(line, "declare the testbench entity before the 'dut'"));
  test.chip = plainName(match[1]);
  if (test.title === '') test.title = test.chip;
  walk.portOf = new Map(match[2].split(',').flatMap((pair) => {
    const [port, signal] = pair.split('=>').map(plainName);
    return port && signal ? [[signal.toLowerCase(), port]] : [];
  }));
}

function portName(walk: Walk, signal: string): string {
  const plain = plainName(signal);
  return walk.portOf.get(plain.toLowerCase()) ?? plain;
}

function assignStep(walk: Walk, match: RegExpExecArray, line: number): TestStep | SourceMessage | null {
  const name = portName(walk, match[1]);
  const value = parseVhdlLiteral(match[2]);
  if (value === null) return failure(line, `can't read the value '${match[2].trim()}'`);
  if (isClockName(name)) return value === 1n ? { kind: 'step', line, count: 1 } : null;
  return { kind: 'set', line, name, value };
}

function assertStep(walk: Walk, match: RegExpExecArray, line: number): TestStep | SourceMessage {
  const value = parseVhdlLiteral(match[3]);
  if (value === null) return failure(line, `can't read the value '${match[3].trim()}'`);
  return { kind: 'assert', line, name: portName(walk, match[1]), equal: match[2] === '=', value };
}

function stepFor(walk: Walk, text: string, line: number): TestStep | SourceMessage | null {
  if (/^phdl:\s*reset$/i.test(text)) return { kind: 'reset', line };
  const assertion = ASSERT.exec(text);
  if (assertion) return assertStep(walk, assertion, line);
  const assignment = ASSIGN.exec(text);
  if (assignment) return assignStep(walk, assignment, line);
  return failure(line, `can't read '${text.split('\n')[0]}'`);
}

function command_inplace(walk: Walk, text: string, line: number): void {
  const entity = /^entity\s+(\S+)\s+is\b/i.exec(text);
  const test = walk.suite.tests.at(-1);
  if (entity) {
    walk.suite.tests.push({ chip: '', title: titleFor(walk, line) ?? '', line, steps: [] });
    walk.lastEntity = line;
    return;
  }
  if (IGNORED.test(text)) return;
  const dut = DUT.exec(text);
  if (dut) return bindDut_inplace(walk, test, dut, line);
  if (!test) return void walk.suite.errors.push(failure(line, "start a testbench with 'entity Chip_tb is'"));
  const step = stepFor(walk, text, line);
  if (step && 'kind' in step) test.steps.push(step);
  else if (step) walk.suite.errors.push(step);
}

function run_inplace(walk: Walk, commands: Command[]): void {
  for (const command of commands) {
    if (command.kind === 'stmt') command_inplace(walk, command.text, command.line);
    else for (let i = 0; i < command.count; i++) run_inplace(walk, command.body);
  }
}

function merged(test: TestCase): TestCase {
  const steps: TestStep[] = [];
  for (const step of test.steps) {
    const last = steps.at(-1);
    if (step.kind === 'step' && last?.kind === 'step' && last.line === step.line) steps[steps.length - 1] = { ...last, count: last.count + step.count };
    else steps.push(step);
  }
  return { ...test, steps };
}

export function parseVhdlTests(source: string): TestSuite {
  const scanned = scanStatements(source, { lineComment: '--', blockComments: false, separators: ';', braces: false });
  const notes = scanned.comments.flatMap((comment) => {
    const match = NOTE.exec(comment.text);
    return match ? [{ text: `phdl: ${match[1].trim()}`, line: comment.line }] : [];
  });
  const statements = [...scanned.statements, ...notes].sort((left, right) => left.line - right.line);
  const suite: TestSuite = { design: null, designLine: 1, tests: [], errors: [] };
  const walk: Walk = { suite, titles: scanned.comments.filter((comment) => TITLE.test(comment.text)), lastEntity: 0, portOf: new Map() };
  run_inplace(walk, buildCommands(statements.flatMap(tokensOf)));
  suite.tests.filter((test) => test.chip === '').forEach((test) => suite.errors.push(failure(test.line, "this testbench has no 'dut: entity work.Chip port map (...)'")));
  return { ...suite, tests: suite.tests.map(merged) };
}
