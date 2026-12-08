import { StreamLanguage, StringStream, type Language, type StreamParser } from '@codemirror/language';
import { BUILTINS, KEYWORDS, TOKEN_TABLE, phdlLanguage } from './language';
import { VHDL_RESERVED } from '../testing/vhdl-names';

export type EditorMode = 'phdl' | 'hdl' | 'vhdl' | 'tst' | 'cmp';

interface BlockState {
  inBlock: boolean;
  afterHeader: boolean;
}

export const HDL_KEYWORDS = ['CHIP', 'IN', 'OUT', 'PARTS', 'BUILTIN', 'CLOCKED', 'true', 'false'];
export const TST_KEYWORDS = ['load', 'output-file', 'compare-to', 'output-list', 'set', 'eval', 'output', 'tick', 'tock', 'repeat', 'while', 'echo', 'reset'];
const VHDL_TYPES = new Set(['std_logic', 'std_logic_vector', 'std_ulogic', 'unsigned', 'signed', 'integer', 'natural', 'boolean', 'bit', 'bit_vector']);
const HDL_KEYWORD_SET = new Set(HDL_KEYWORDS);
const TST_KEYWORD_SET = new Set(TST_KEYWORDS);

function blockComment(stream: StringStream, state: BlockState): string | null {
  if (!state.inBlock && !stream.match('/*')) return null;
  state.inBlock = true;
  while (!stream.eol()) {
    if (stream.match('*/')) {
      state.inBlock = false;
      return 'comment';
    }
    stream.next();
  }
  return 'comment';
}

function hdlWord(word: string, state: BlockState): string {
  if (state.afterHeader) {
    state.afterHeader = false;
    return 'chipDefinition';
  }
  if (word === 'CHIP') state.afterHeader = true;
  if (HDL_KEYWORD_SET.has(word)) return 'keyword';
  return /^[A-Z]/.test(word) ? 'typeName' : 'variableName';
}

function hdlSymbol(stream: StringStream): string | null {
  if (stream.match(/^\d+/)) return 'number';
  if (stream.match(/^\.\./) || stream.match(/^=/)) return 'operator';
  if (stream.match(/^[{}()[\],;:]/)) return 'punctuation';
  stream.next();
  return null;
}

const hdlParser: StreamParser<BlockState> = {
  name: 'hdl',
  startState: () => ({ inBlock: false, afterHeader: false }),
  token(stream, state) {
    const block = blockComment(stream, state);
    if (block) return block;
    if (stream.eatSpace()) return null;
    if (stream.match(/^\/\/.*/)) return 'comment';
    if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*/)) return hdlWord(stream.current(), state);
    return hdlSymbol(stream);
  },
  languageData: { commentTokens: { line: '//', block: { open: '/*', close: '*/' } } },
  tokenTable: TOKEN_TABLE,
};

function vhdlWord(word: string, state: BlockState): string {
  const lower = word.toLowerCase();
  if (state.afterHeader) {
    state.afterHeader = false;
    return 'chipDefinition';
  }
  if (lower === 'entity') state.afterHeader = true;
  if (VHDL_RESERVED.has(lower)) return 'keyword';
  return VHDL_TYPES.has(lower) ? 'typeName' : 'variableName';
}

function vhdlSymbol(stream: StringStream): string | null {
  if (stream.match(/^[bxo]?"[^"]*"?/i) || stream.match(/^'.'/)) return 'string';
  if (stream.match(/^\d+(\.\d+)?/)) return 'number';
  if (stream.match(/^(<=|=>|\/=|>=|:=|[-+*/&<>=])/)) return 'operator';
  if (stream.match(/^[()[\],;:.]/)) return 'punctuation';
  stream.next();
  return null;
}

const vhdlParser: StreamParser<BlockState> = {
  name: 'vhdl',
  startState: () => ({ inBlock: false, afterHeader: false }),
  token(stream, state) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^--.*/)) return 'comment';
    if (stream.match(/^\\[^\\]*\\/)) return vhdlWord(stream.current(), state);
    if (stream.match(/^[bxo]"/i, false)) return vhdlSymbol(stream);
    if (stream.match(/^[A-Za-z][A-Za-z0-9_]*/)) return vhdlWord(stream.current(), state);
    return vhdlSymbol(stream);
  },
  languageData: { commentTokens: { line: '--' } },
  tokenTable: TOKEN_TABLE,
};

const tstParser: StreamParser<BlockState> = {
  name: 'tst',
  startState: () => ({ inBlock: false, afterHeader: false }),
  token(stream, state) {
    const block = blockComment(stream, state);
    if (block) return block;
    if (stream.eatSpace()) return null;
    if (stream.match(/^\/\/.*/)) return 'comment';
    if (stream.match(/^%[BXDS][0-9A-Fa-f.\-]*/)) return 'number';
    if (stream.match(/^-?\d+/)) return 'number';
    if (stream.match(/^[A-Za-z_][\w.-]*/)) return TST_KEYWORD_SET.has(stream.current()) ? 'keyword' : 'variableName';
    if (stream.match(/^[{}(),;]/)) return 'punctuation';
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: '//', block: { open: '/*', close: '*/' } } },
};

const cmpParser: StreamParser<BlockState> = {
  name: 'cmp',
  startState: () => ({ inBlock: false, afterHeader: false }),
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match('|')) return 'punctuation';
    if (stream.match('*')) return 'atom';
    if (stream.match(/^-?[0-9A-F]+(?=\s*\|)/)) return 'number';
    if (stream.match(/^[^|\s]+/)) return 'variableName';
    stream.next();
    return null;
  },
};

const LANGUAGES: Record<EditorMode, Language> = {
  phdl: phdlLanguage,
  hdl: StreamLanguage.define(hdlParser),
  vhdl: StreamLanguage.define(vhdlParser),
  tst: StreamLanguage.define(tstParser),
  cmp: StreamLanguage.define(cmpParser),
};

export function languageFor(mode: EditorMode): Language {
  return LANGUAGES[mode];
}

export function completionWords(mode: EditorMode): { keywords: string[]; builtins: string[] } {
  if (mode === 'hdl') return { keywords: HDL_KEYWORDS, builtins: ['Nand', 'Not', 'And', 'Or', 'Xor', 'Mux', 'DMux', 'DFF', 'Bit', 'Register'] };
  if (mode === 'vhdl') return { keywords: ['entity', 'architecture', 'is', 'port', 'in', 'out', 'begin', 'end', 'signal', 'process', 'library', 'use', 'map', 'downto', 'others', 'assert', 'report', 'severity', 'wait', 'for', 'loop'], builtins: [...VHDL_TYPES] };
  if (mode === 'tst') return { keywords: TST_KEYWORDS, builtins: [] };
  if (mode === 'cmp') return { keywords: [], builtins: [] };
  return { keywords: KEYWORDS, builtins: BUILTINS };
}
