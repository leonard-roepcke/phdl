import type { EditorView } from '@codemirror/view';
import { Vim, getCM, type CodeMirrorV } from '@replit/codemirror-vim';

export interface VimCommands {
  save(): void;
  compile(): void;
  previousTab(): void;
  nextTab(): void;
  browse(): void;
  openChip(name: string): void;
  language(name: string): void;
}

let commands: VimCommands | null = null;
let defined = false;

function wordUnderCursor(cm: CodeMirrorV): string {
  const cursor = cm.getCursor();
  const line = cm.getLine(cursor.line);
  const before = /\w*$/.exec(line.slice(0, cursor.ch))?.[0] ?? '';
  const after = /^\w*/.exec(line.slice(cursor.ch))?.[0] ?? '';
  return before + after;
}

function action(name: string, keys: string[], run: (cm: CodeMirrorV) => void): void {
  Vim.defineAction(name, (cm) => run(cm));
  keys.forEach((key) => Vim.mapCommand(key, 'action', name, {}, { context: 'normal' }));
}

export function defineVimCommands(next: VimCommands): void {
  commands = next;
  if (defined) return;
  defined = true;
  Vim.defineEx('write', 'w', () => commands?.save());
  Vim.defineEx('make', 'mak', () => commands?.compile());
  Vim.defineEx('lang', 'lang', (_cm: unknown, params: { args?: string[] }) => commands?.language(params.args?.[0] ?? ''));
  action('phdlPreviousTab', ['H', '[b'], () => commands?.previousTab());
  action('phdlNextTab', ['L', ']b'], () => commands?.nextTab());
  action('phdlBrowse', ['<Space><Space>', '<Space>ff'], () => commands?.browse());
  action('phdlCompile', ['<Space>cc'], () => commands?.compile());
  action('phdlOpenChip', ['gd'], (cm) => commands?.openChip(wordUnderCursor(cm)));
}

export function watchVimMode(view: EditorView, onMode: (mode: string) => void): void {
  const cm = getCM(view);
  if (!cm) return;
  onMode('NORMAL');
  cm.on('vim-mode-change', (event: { mode: string }) => onMode(event.mode.toUpperCase()));
}
