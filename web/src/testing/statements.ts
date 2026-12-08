export interface Statement {
  text: string;
  line: number;
}

export interface ScanOptions {
  lineComment: string;
  blockComments: boolean;
  separators: string;
  braces: boolean;
}

export interface Scanned {
  statements: Statement[];
  comments: Statement[];
}

interface Cursor {
  source: string;
  pos: number;
  line: number;
  text: string;
  start: number;
  result: Scanned;
}

function flush_inplace(cursor: Cursor): void {
  const text = cursor.text.trim();
  if (text !== '') cursor.result.statements.push({ text, line: cursor.start });
  cursor.text = '';
}

function advance_inplace(cursor: Cursor, count: number): void {
  for (let i = 0; i < count; i++) {
    if (cursor.source[cursor.pos] === '\n') cursor.line++;
    cursor.pos++;
  }
}

function skipLineComment_inplace(cursor: Cursor): void {
  const end = cursor.source.indexOf('\n', cursor.pos);
  const stop = end === -1 ? cursor.source.length : end;
  cursor.result.comments.push({ text: cursor.source.slice(cursor.pos, stop), line: cursor.line });
  cursor.pos = stop;
}

function skipBlockComment_inplace(cursor: Cursor): void {
  const end = cursor.source.indexOf('*/', cursor.pos + 2);
  advance_inplace(cursor, (end === -1 ? cursor.source.length : end + 2) - cursor.pos);
}

function takeQuoted_inplace(cursor: Cursor): void {
  const end = cursor.source.indexOf('"', cursor.pos + 1);
  const stop = end === -1 ? cursor.source.length : end + 1;
  cursor.text += cursor.source.slice(cursor.pos, stop);
  advance_inplace(cursor, stop - cursor.pos);
}

function append_inplace(cursor: Cursor, char: string): void {
  if (cursor.text.trim() === '' && char.trim() !== '') cursor.start = cursor.line;
  cursor.text += char;
  advance_inplace(cursor, 1);
}

function step_inplace(cursor: Cursor, options: ScanOptions): void {
  const char = cursor.source[cursor.pos];
  if (cursor.source.startsWith(options.lineComment, cursor.pos)) return skipLineComment_inplace(cursor);
  if (options.blockComments && cursor.source.startsWith('/*', cursor.pos)) return skipBlockComment_inplace(cursor);
  if (char === '"') {
    if (cursor.text.trim() === '') cursor.start = cursor.line;
    return takeQuoted_inplace(cursor);
  }
  if (options.separators.includes(char)) {
    flush_inplace(cursor);
    return advance_inplace(cursor, 1);
  }
  if (options.braces && (char === '{' || char === '}')) {
    flush_inplace(cursor);
    cursor.result.statements.push({ text: char, line: cursor.line });
    return advance_inplace(cursor, 1);
  }
  append_inplace(cursor, char);
}

export function scanStatements(source: string, options: ScanOptions): Scanned {
  const cursor: Cursor = { source, pos: 0, line: 1, text: '', start: 1, result: { statements: [], comments: [] } };
  while (cursor.pos < source.length) step_inplace(cursor, options);
  flush_inplace(cursor);
  return cursor.result;
}

export function lineAfter(text: string, line: number, offset: number): number {
  return line + (text.slice(0, offset).match(/\n/g)?.length ?? 0);
}
