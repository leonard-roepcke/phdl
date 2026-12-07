import type { SourceMessage } from '../engine/types';

export type TestStep =
  | { kind: 'set'; line: number; name: string; value: bigint }
  | { kind: 'step'; line: number; count: number }
  | { kind: 'reset'; line: number }
  | { kind: 'assert'; line: number; name: string; equal: boolean; value: bigint };

export interface TestCase {
  chip: string;
  title: string;
  line: number;
  steps: TestStep[];
}

export interface TestSuite {
  design: string | null;
  designLine: number;
  tests: TestCase[];
  errors: SourceMessage[];
}

const USE = /^use\s+"([^"]+)"$/;
const HEADER = /^test\s+(\w+)(?:\s+"([^"]*)")?\s*:$/;
const SET = /^(\w+)\s*=\s*(\S+)$/;
const ASSERT = /^(\w+)\s*(==|!=)\s*(\S+)$/;
const STEP = /^step(?:\s+(\d+))?$/;

export function parseNumber(text: string): bigint | null {
  const literal = text.replace(/_/g, '').toLowerCase();
  if (literal === 'true') return 1n;
  if (literal === 'false') return 0n;
  if (!/^(0x[0-9a-f]+|0b[01]+|0o[0-7]+|\d+)$/.test(literal)) return null;
  return BigInt(literal);
}

function failure(line: number, msg: string): SourceMessage {
  return { line, col: 1, msg };
}

function splitList(text: string): string[] {
  return text.split(',').map((part) => part.trim()).filter(Boolean);
}

function parseSets(text: string, line: number): TestStep[] | SourceMessage {
  const steps: TestStep[] = [];
  for (const part of splitList(text)) {
    const match = SET.exec(part);
    const value = match ? parseNumber(match[2]) : null;
    if (!match || value === null) return failure(line, `can't read '${part}'; write 'name = value'`);
    steps.push({ kind: 'set', line, name: match[1], value });
  }
  return steps;
}

function parseAsserts(text: string, line: number): TestStep[] | SourceMessage {
  const steps: TestStep[] = [];
  for (const part of splitList(text)) {
    const match = ASSERT.exec(part);
    const value = match ? parseNumber(match[3]) : null;
    if (!match || value === null) return failure(line, `can't read '${part}'; write 'assert name == value'`);
    steps.push({ kind: 'assert', line, name: match[1], equal: match[2] === '==', value });
  }
  return steps;
}

function parseStatement(text: string, line: number): TestStep[] | SourceMessage {
  if (text === 'reset') return [{ kind: 'reset', line }];
  const step = STEP.exec(text);
  if (step) return [{ kind: 'step', line, count: Number(step[1] ?? 1) }];
  if (text.startsWith('assert ')) return parseAsserts(text.slice(7), line);
  return parseSets(text, line);
}

export function isTestFile(name: string): boolean {
  return /\.test\.phdl$/i.test(name);
}

export function parseTests(source: string): TestSuite {
  const suite: TestSuite = { design: null, designLine: 1, tests: [], errors: [] };
  source.split('\n').forEach((raw, index) => {
    const line = index + 1;
    const text = raw.replace(/#.*$/, '').trim();
    if (text === '') return;
    const use = USE.exec(text);
    const header = HEADER.exec(text);
    const current = suite.tests.at(-1);
    if (use) {
      suite.design = use[1];
      suite.designLine = line;
    } else if (header) {
      suite.tests.push({ chip: header[1], title: header[2] ?? header[1], line, steps: [] });
    } else if (!current || !/^\s/.test(raw)) {
      suite.errors.push(failure(line, `expected 'use "file.phdl"' or 'test Chip "name":'`));
    } else {
      const parsed = parseStatement(text, line);
      if (Array.isArray(parsed)) current.steps.push(...parsed);
      else suite.errors.push(parsed);
    }
  });
  if (suite.design === null) suite.errors.push(failure(1, 'name the design to test on its own line, e.g. use "adder.phdl"'));
  return suite;
}
