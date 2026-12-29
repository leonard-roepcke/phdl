import { closingParen, splitArgs } from './source.ts';

export const OPEN = '_';

export interface GateExpr {
  callee: string;
  args: string[];
}

const OPERATORS: Record<string, string> = { and_: '&', or_: '|', xor: '^' };
const CALLEES: Record<string, string> = { '&': 'and_', '|': 'or_', '^': 'xor' };
const SIMPLE = /^~?[\w.]+(\[[^\]]*\])?$/;

function wrapsWhole(text: string): boolean {
  return text.startsWith('(') && closingParen(text, 0) === text.length - 1;
}

function unwrap(text: string): string {
  const trimmed = text.trim();
  return wrapsWhole(trimmed) ? unwrap(trimmed.slice(1, -1)) : trimmed;
}

function isCall(text: string): boolean {
  const open = text.indexOf('(');
  return open > 0 && /^[\w.]+(\[[^\]]*\])?$/.test(text.slice(0, open)) && closingParen(text, open) === text.length - 1;
}

function topLevelOperators(text: string): { index: number; op: string }[] {
  const found: { index: number; op: string }[] = [];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if ('([{'.includes(char)) depth++;
    if (')]}'.includes(char)) depth--;
    if (depth === 0 && char in CALLEES) found.push({ index: i, op: char });
  }
  return found;
}

export function parseGate(text: string): GateExpr | null {
  const rhs = unwrap(text);
  if (isCall(rhs)) {
    const open = rhs.indexOf('(');
    return { callee: rhs.slice(0, open), args: splitArgs(rhs.slice(open + 1, -1)) };
  }
  const operators = topLevelOperators(rhs);
  if (operators.length === 1) {
    const [{ index, op }] = operators;
    return { callee: CALLEES[op], args: [unwrap(rhs.slice(0, index)), unwrap(rhs.slice(index + 1))] };
  }
  if (operators.length === 0 && rhs.startsWith('~')) return { callee: 'not_', args: [unwrap(rhs.slice(1))] };
  return null;
}

function operand(text: string): string {
  return SIMPLE.test(text) || isCall(text) ? text : `(${text})`;
}

export function formatGate(gate: GateExpr): string {
  const open = gate.args.some((arg) => arg.replace(/^\w+\s*=\s*/, '') === OPEN);
  const op = OPERATORS[gate.callee];
  if (op && gate.args.length === 2 && !open) return `${operand(gate.args[0])} ${op} ${operand(gate.args[1])}`;
  if (gate.callee === 'not_' && gate.args.length === 1 && !open) return `~${operand(gate.args[0])}`;
  return `${gate.callee}(${gate.args.join(', ')})`;
}

export function gateBase(gate: GateExpr): string {
  return gate.callee.replace(/_$/, '').replace(/^[A-Z]/, (letter) => letter.toLowerCase()).replace(/\W/g, '');
}

export function replaceName(text: string, name: string, replacement: string): string {
  return text.replace(new RegExp(`\\b${name}(\\.\\w+)?\\b(?!\\s*=(?!=))`, 'g'), replacement);
}

export function normalize(rhs: string): string {
  const gate = parseGate(rhs);
  return gate ? formatGate({ ...gate, args: gate.args.map(normalize) }) : rhs;
}
