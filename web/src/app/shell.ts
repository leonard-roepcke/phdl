import { el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import { createResizer } from '../ui/resizer';
import { loadLayout, saveLayout } from './storage';

export interface ShellParts {
  topbar: HTMLElement;
  schematic: HTMLElement;
  waveform: HTMLElement;
  statusbar: HTMLElement;
}

export interface Shell {
  root: HTMLElement;
  editorHost: HTMLElement;
  editorMeta: HTMLElement;
  editorFile: HTMLElement;
}

const DEFAULTS = {
  editor: Math.round(Math.min(520, Math.max(380, window.innerWidth * 0.32))),
  editorHeight: Math.round(Math.min(420, Math.max(220, window.innerHeight * 0.34))),
  wave: Math.round(Math.min(260, Math.max(180, window.innerHeight * 0.24))),
};

function persistingSetter(root: HTMLElement, key: keyof typeof DEFAULTS, cssVar: string, layout: Record<string, number>) {
  return (size: number) => {
    root.style.setProperty(cssVar, `${size}px`);
    layout[key] = size;
    saveLayout(layout);
  };
}

export function createShell(parts: ShellParts): Shell {
  const layout = { ...DEFAULTS, ...loadLayout() };
  const editorHost = el('div', { class: 'editor-host' });
  const editorMeta = el('span', { class: 'editor-meta' });
  const editorFile = el('span', { text: 'untitled.phdl' });
  const editorPane = el('section', { class: 'panel editor-pane' }, [
    el('header', { class: 'panel-header editor-head' }, [
      el('div', { class: 'file-tab' }, [icon(ICONS.file), editorFile]),
      editorMeta,
      el('div', { class: 'panel-actions' }, [el('span', { class: 'hint' }, [el('kbd', { text: 'Ctrl' }), el('kbd', { text: '↵' }), el('span', { text: 'compile' })])]),
    ]),
    editorHost,
  ]);
  const workspace = el('main', { class: 'workspace' });
  const root = el('div', { class: 'app' }, [parts.topbar, workspace, parts.statusbar]);
  const right = el('div', { class: 'right' });
  const editorResizer = createResizer({ axis: 'x', min: 340, max: () => window.innerWidth * 0.6, initial: layout.editor, onResize: persistingSetter(root, 'editor', '--editor-width', layout) });
  const editorResizerStacked = createResizer({ axis: 'y', min: 140, max: () => window.innerHeight * 0.6, initial: layout.editorHeight, onResize: persistingSetter(root, 'editorHeight', '--editor-height', layout) });
  editorResizer.classList.add('editor-resizer-side');
  editorResizerStacked.classList.add('editor-resizer-stacked');
  const waveResizer = createResizer({ axis: 'y', min: 120, max: () => window.innerHeight * 0.6, initial: layout.wave, invert: true, onResize: persistingSetter(root, 'wave', '--wave-height', layout) });
  right.append(parts.schematic, waveResizer, parts.waveform);
  workspace.append(editorPane, editorResizer, editorResizerStacked, right);
  return { root, editorHost, editorMeta, editorFile };
}
