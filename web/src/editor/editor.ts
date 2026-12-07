import { EditorState, type Extension, type Text } from '@codemirror/state';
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
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, foldGutter, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { lintGutter, setDiagnostics, type Diagnostic } from '@codemirror/lint';
import { BUILTINS, KEYWORDS, phdlHighlightStyle, phdlLanguage } from './language';
import { editorTheme } from './theme';
import type { SourceMessage } from '../engine/types';

export interface SourceEditor {
  readonly view: EditorView;
  getSource(): string;
  setSource(text: string): void;
  loadDocument(text: string): void;
  showMessages(errors: SourceMessage[], warnings: SourceMessage[]): void;
  revealLine(line: number): void;
  setChipNames(names: string[]): void;
  focus(): void;
}

interface EditorOptions {
  parent: HTMLElement;
  initial: string;
  onChange(source: string): void;
  onCompile(): void;
  onCursor(line: number, col: number): void;
}

function toDiagnostic(doc: Text, message: SourceMessage, severity: 'error' | 'warning'): Diagnostic {
  const lineNumber = Math.min(Math.max(1, message.line), doc.lines);
  const line = doc.line(lineNumber);
  const from = Math.min(line.from + Math.max(0, message.col - 1), line.to);
  const endCol = message.end_col ?? message.col + 1;
  const to = Math.max(from, Math.min(line.from + Math.max(0, endCol - 1), line.to));
  const span = to > from ? { from, to } : { from: line.from, to: line.to };
  return { ...span, severity, message: message.msg, source: 'phdl' };
}

function completionSource(chipNames: () => string[]) {
  return (context: CompletionContext): CompletionResult | null => {
    const word = context.matchBefore(/[A-Za-z_][A-Za-z0-9_]*/);
    if (!word || (word.from === word.to && !context.explicit)) return null;
    const options = [
      ...KEYWORDS.map((label) => ({ label, type: 'keyword' })),
      ...BUILTINS.map((label) => ({ label, type: 'function', detail: 'builtin' })),
      ...chipNames().map((label) => ({ label, type: 'class', detail: 'chip' })),
      { label: 'Wire', type: 'type' },
    ];
    return { from: word.from, options, validFor: /^[A-Za-z0-9_]*$/ };
  };
}

function baseExtensions(options: EditorOptions, chipNames: () => string[]): Extension[] {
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
    autocompletion({ override: [completionSource(chipNames)], icons: false }),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    lintGutter(),
    phdlLanguage,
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

export function createEditor(options: EditorOptions): SourceEditor {
  let chipNames: string[] = [];
  const extensions = [baseExtensions(options, () => chipNames), listeners(options)];
  const view = new EditorView({
    parent: options.parent,
    state: EditorState.create({ doc: options.initial, extensions }),
  });
  return {
    view,
    getSource: () => view.state.doc.toString(),
    setSource(text) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: 0 }, scrollIntoView: true });
    },
    loadDocument(text) {
      view.setState(EditorState.create({ doc: text, extensions }));
      options.onChange(text);
      options.onCursor(1, 1);
    },
    showMessages(errors, warnings) {
      const doc = view.state.doc;
      const diagnostics = [
        ...errors.map((message) => toDiagnostic(doc, message, 'error')),
        ...warnings.map((message) => toDiagnostic(doc, message, 'warning')),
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
    focus: () => view.focus(),
  };
}
