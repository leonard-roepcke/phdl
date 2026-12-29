import { Compartment, EditorState, Transaction, type Extension, type Text } from '@codemirror/state';
import { vim } from '@replit/codemirror-vim';
import { watchVimMode } from './vim';
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, undo } from '@codemirror/commands';
import { bracketMatching, foldGutter, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { lintGutter, setDiagnostics, type Diagnostic } from '@codemirror/lint';
import { phdlHighlightStyle } from './language';
import { completionWords, languageFor, type EditorMode } from './languages';
import { editorTheme } from './theme';
import type { SourceMessage } from '../engine/types';

export interface SourceEditor {
  readonly view: EditorView;
  getSource(): string;
  setSource(text: string): void;
  loadDocument(text: string, mode: EditorMode): void;
  showMessages(errors: SourceMessage[], warnings: SourceMessage[], infos?: SourceMessage[]): void;
  revealLine(line: number): void;
  setChipNames(names: string[]): void;
  setVim(enabled: boolean): void;
  replaceSource(text: string, undoable?: boolean): void;
  undo(): boolean;
  focus(): void;
}

interface EditorOptions {
  parent: HTMLElement;
  initial: string;
  mode: EditorMode;
  onChange(source: string): void;
  onCompile(): void;
  onCursor(line: number, col: number): void;
  onOpenChip(name: string): void;
  onVimMode(mode: string | null): void;
}

function toDiagnostic(doc: Text, message: SourceMessage, severity: 'error' | 'warning' | 'info'): Diagnostic {
  const lineNumber = Math.min(Math.max(1, message.line), doc.lines);
  const line = doc.line(lineNumber);
  const from = Math.min(line.from + Math.max(0, message.col - 1), line.to);
  const endCol = message.end_col ?? message.col + 1;
  const to = Math.max(from, Math.min(line.from + Math.max(0, endCol - 1), line.to));
  const span = to > from ? { from, to } : { from: line.from, to: line.to };
  return { ...span, severity, message: message.msg, source: 'phdl' };
}

function completionSource(chipNames: () => string[], mode: () => EditorMode) {
  return (context: CompletionContext): CompletionResult | null => {
    const word = context.matchBefore(/[A-Za-z_][A-Za-z0-9_]*/);
    if (!word || (word.from === word.to && !context.explicit)) return null;
    const words = completionWords(mode());
    const options = [
      ...words.keywords.map((label) => ({ label, type: 'keyword' })),
      ...words.builtins.map((label) => ({ label, type: 'function', detail: 'builtin' })),
      ...chipNames().map((label) => ({ label, type: 'class', detail: 'chip' })),
      ...(mode() === 'phdl' ? [{ label: 'Wire', type: 'type' }] : []),
    ];
    return { from: word.from, options, validFor: /^[A-Za-z0-9_]*$/ };
  };
}

function baseExtensions(options: EditorOptions, chipNames: () => string[], mode: () => EditorMode): Extension[] {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    foldGutter({ markerDOM: (open) => Object.assign(document.createElement('span'), { className: 'cm-fold-marker', textContent: open ? '▾' : '▸' }) }),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    indentUnit.of('    '),
    bracketMatching(),
    closeBrackets(),
    autocompletion({ override: [completionSource(chipNames, mode)], icons: false }),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    lintGutter(),
    syntaxHighlighting(phdlHighlightStyle),
    editorTheme,
    keymap.of([
      { key: 'Mod-Enter', run: () => { options.onCompile(); return true; }, preventDefault: true },
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...completionKeymap,
      indentWithTab,
    ]),
  ];
}

function listeners(options: EditorOptions): Extension {
  return EditorView.updateListener.of((update) => {
    if (update.docChanged) options.onChange(update.state.doc.toString());
    if (!update.selectionSet && !update.docChanged) return;
    const head = update.state.selection.main.head;
    const line = update.state.doc.lineAt(head);
    options.onCursor(line.number, head - line.from + 1);
  });
}

function chipOpener(options: EditorOptions, chipNames: () => string[]): Extension {
  return EditorView.domEventHandlers({
    dblclick(event, view) {
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      const word = pos === null ? null : view.state.wordAt(pos);
      const name = word ? view.state.sliceDoc(word.from, word.to) : '';
      if (!chipNames().includes(name)) return false;
      options.onOpenChip(name);
      return false;
    },
  });
}

export function createEditor(options: EditorOptions): SourceEditor {
  let chipNames: string[] = [];
  let vimEnabled = false;
  let mode = options.mode;
  const vimSlot = new Compartment();
  const languageSlot = new Compartment();
  const extensions = () => [
    vimSlot.of(vimEnabled ? vim() : []),
    languageSlot.of(languageFor(mode)),
    baseExtensions(options, () => chipNames, () => mode),
    listeners(options),
    chipOpener(options, () => chipNames),
  ];
  const announceMode = () => (vimEnabled ? watchVimMode(view, options.onVimMode) : options.onVimMode(null));
  const view = new EditorView({
    parent: options.parent,
    state: EditorState.create({ doc: options.initial, extensions: extensions() }),
  });
  return {
    view,
    getSource: () => view.state.doc.toString(),
    setSource(text) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: 0 }, scrollIntoView: true });
    },
    loadDocument(text, nextMode) {
      mode = nextMode;
      view.setState(EditorState.create({ doc: text, extensions: extensions() }));
      announceMode();
      options.onChange(text);
      options.onCursor(1, 1);
    },
    showMessages(errors, warnings, infos = []) {
      const doc = view.state.doc;
      const diagnostics = [
        ...errors.map((message) => toDiagnostic(doc, message, 'error')),
        ...warnings.map((message) => toDiagnostic(doc, message, 'warning')),
        ...infos.map((message) => toDiagnostic(doc, message, 'info')),
      ];
      view.dispatch(setDiagnostics(view.state, diagnostics));
    },
    revealLine(lineNumber) {
      const line = view.state.doc.line(Math.min(Math.max(1, lineNumber), view.state.doc.lines));
      view.dispatch({ selection: { anchor: line.from, head: line.to }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
      view.focus();
    },
    setChipNames(names) {
      chipNames = names;
    },
    replaceSource(text, undoable = true) {
      const current = view.state.doc.toString();
      let start = 0;
      while (start < current.length && start < text.length && current[start] === text[start]) start++;
      let end = 0;
      while (end < current.length - start && end < text.length - start && current[current.length - 1 - end] === text[text.length - 1 - end]) end++;
      view.dispatch({ changes: { from: start, to: current.length - end, insert: text.slice(start, text.length - end) }, annotations: Transaction.addToHistory.of(undoable) });
    },
    setVim(enabled) {
      vimEnabled = enabled;
      view.dispatch({ effects: vimSlot.reconfigure(enabled ? vim() : []) });
      announceMode();
    },
    undo: () => undo(view),
    focus: () => view.focus(),
  };
}
