import { HighlightStyle, StreamLanguage, StringStream, type StreamParser } from '@codemirror/language';
import { Tag, tags } from '@lezer/highlight';

export const KEYWORDS = ['chip', 'for', 'in', 'if', 'elif', 'else', 'and', 'or', 'not', 'return', 'pass', 'assert', 'test', 'use'];

export const BUILTINS = [
  'nand', 'nor', 'and_', 'or_', 'xor', 'xnor', 'not_', 'buf',
  'reg', 'ram', 'rom', 'cat', 'rep', 'zext', 'sext', 'len', 'range',
  'reduce_and', 'reduce_or', 'reduce_xor',
];

const KEYWORD_SET = new Set(KEYWORDS);
const BUILTIN_SET = new Set(BUILTINS);
const NUMBER_PATTERN = /^(0x[0-9a-fA-F_]+|0b[01_]+|0o[0-7_]+|[0-9][0-9_]*)/;
const OPERATOR_PATTERN = /^(->|\*\*|<<|>>|<=|>=|==|!=|\/\/|[-+*/%&|^~<>=])/;

const chipDefinition = Tag.define();
const builtinCall = Tag.define();
const wireType = Tag.define();
const arrow = Tag.define();

export const TOKEN_TABLE = {
  chipDefinition,
  builtinCall,
  wireType,
  arrow,
  punctuation: tags.punctuation,
};

interface PhdlState {
  afterChip: boolean;
  lineIndent: number;
  opensBlock: boolean;
}

function tokenWord(stream: StringStream, state: PhdlState): string | null {
  const word = stream.current();
  if (state.afterChip) {
    state.afterChip = false;
    return 'chipDefinition';
  }
  if (word === 'chip') {
    state.afterChip = true;
    return 'keyword';
  }
  if (KEYWORD_SET.has(word)) return 'keyword';
  if (word === 'Wire') return 'wireType';
  if (BUILTIN_SET.has(word)) return 'builtinCall';
  if (/^[A-Z]/.test(word)) return 'typeName';
  if (word === 'clk' || word === 'clock') return 'atom';
  return 'variableName';
}

function tokenOther(stream: StringStream): string | null {
  if (stream.match(NUMBER_PATTERN)) return 'number';
  if (stream.match(/^"([^"\\]|\\.)*"?/) || stream.match(/^'([^'\\]|\\.)*'?/)) return 'string';
  if (stream.match('->')) return 'arrow';
  if (stream.match(OPERATOR_PATTERN)) return 'operator';
  if (stream.match(/^[()[\]{},.:]/)) return 'punctuation';
  stream.next();
  return null;
}

export const phdlParser: StreamParser<PhdlState> = {
  name: 'phdl',
  startState: () => ({ afterChip: false, lineIndent: 0, opensBlock: false }),
  token(stream, state) {
    if (stream.sol()) {
      state.lineIndent = stream.indentation();
      state.opensBlock = false;
    }
    if (stream.eatSpace()) return null;
    if (stream.match(/^#.*/)) return 'comment';
    const token = stream.match(/^[A-Za-z_][A-Za-z0-9_]*/) ? tokenWord(stream, state) : tokenOther(stream);
    state.opensBlock = stream.current() === ':';
    return token;
  },
  languageData: {
    commentTokens: { line: '#' },
    indentOnInput: /^\s*(else|elif)\b/,
  },
  indent(state, textAfter, context) {
    const base = state.lineIndent;
    if (/^(else|elif)\b/.test(textAfter.trim())) return Math.max(0, base - context.unit);
    return state.opensBlock ? base + context.unit : base;
  },
  tokenTable: TOKEN_TABLE,
};

export const phdlLanguage = StreamLanguage.define(phdlParser);

export const phdlHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, class: 'tk-keyword' },
  { tag: chipDefinition, class: 'tk-def' },
  { tag: builtinCall, class: 'tk-builtin' },
  { tag: wireType, class: 'tk-type' },
  { tag: tags.typeName, class: 'tk-type' },
  { tag: tags.number, class: 'tk-number' },
  { tag: tags.string, class: 'tk-string' },
  { tag: tags.comment, class: 'tk-comment' },
  { tag: tags.operator, class: 'tk-operator' },
  { tag: arrow, class: 'tk-arrow' },
  { tag: tags.atom, class: 'tk-atom' },
  { tag: tags.punctuation, class: 'tk-punct' },
  { tag: tags.variableName, class: 'tk-var' },
]);

const TOKEN_CLASS: Record<string, string> = {
  keyword: 'tk-keyword',
  chipDefinition: 'tk-def',
  builtinCall: 'tk-builtin',
  wireType: 'tk-type',
  typeName: 'tk-type',
  number: 'tk-number',
  string: 'tk-string',
  comment: 'tk-comment',
  operator: 'tk-operator',
  arrow: 'tk-arrow',
  atom: 'tk-atom',
  punctuation: 'tk-punct',
  variableName: 'tk-var',
};

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function highlightLine(line: string, state: PhdlState): string {
  const stream = new StringStream(line, 4, 4);
  let html = '';
  while (!stream.eol()) {
    const token = phdlParser.token(stream, state);
    const text = escapeHtml(stream.current());
    const className = token ? TOKEN_CLASS[token] : undefined;
    html += className ? `<span class="${className}">${text}</span>` : text;
    stream.start = stream.pos;
  }
  return html;
}

export function highlightToHtml(code: string): string {
  const state = phdlParser.startState!(4);
  return code.split('\n').map((line) => highlightLine(line, state)).join('\n');
}
