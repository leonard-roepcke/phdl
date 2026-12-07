import { el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import { createResizer } from '../ui/resizer';
import { loadLayout, saveLayout } from './storage';

export interface ShellParts {
  topbar: HTMLElement;
  schematic: HTMLElement;
  io: HTMLElement;
  library: HTMLElement;
  waveform: HTMLElement;
  statusbar: HTMLElement;
}

export interface Shell {
  root: HTMLElement;
  editorHost: HTMLElement;
  editorMeta: HTMLElement;
  editorFile: HTMLElement;
  selectTab(name: 'io' | 'chips'): void;
}

const DEFAULTS = {
  editor: Math.round(Math.min(520, Math.max(380, window.innerWidth * 0.32))),
  sidebar: window.innerWidth < 1400 ? 264 : 296,
  wave: Math.round(Math.min(260, Math.max(180, window.innerHeight * 0.24))),
};

function sidebar(parts: ShellParts): { root: HTMLElement; select(name: 'io' | 'chips'): void } {
  const panes = { io: el('div', { class: 'side-pane is-active' }, [parts.io]), chips: el('div', { class: 'side-pane' }, [parts.library]) };
  const tabs = {
    io: el('button', { class: 'side-tab is-active' }, [icon(ICONS.io), el('span', { text: 'I/O' })]),
    chips: el('button', { class: 'side-tab' }, [icon(ICONS.chip), el('span', { text: 'Chips' })]),
  };
  const select = (name: 'io' | 'chips') => {
    (Object.keys(panes) as ('io' | 'chips')[]).forEach((key) => {
      panes[key].classList.toggle('is-active', key === name);
      tabs[key].classList.toggle('is-active', key === name);
    });
  };
  tabs.io.addEventListener('click', () => select('io'));
  tabs.chips.addEventListener('click', () => select('chips'));
  const root = el('aside', { class: 'panel sidebar' }, [
    el('div', { class: 'side-tabs' }, [tabs.io, tabs.chips]),
    el('div', { class: 'side-body' }, [panes.io, panes.chips]),
  ]);
  return { root, select };
}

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
  const side = sidebar(parts);
  const workspace = el('main', { class: 'workspace' });
  const root = el('div', { class: 'app' }, [parts.topbar, workspace, parts.statusbar]);
  const right = el('div', { class: 'right' });
  const rightTop = el('div', { class: 'right-top' });
  const editorResizer = createResizer({ axis: 'x', min: 340, max: () => window.innerWidth * 0.6, initial: layout.editor, onResize: persistingSetter(root, 'editor', '--editor-width', layout) });
  const sideResizer = createResizer({ axis: 'x', min: 240, max: () => 460, initial: layout.sidebar, invert: true, onResize: persistingSetter(root, 'sidebar', '--sidebar-width', layout) });
  const waveResizer = createResizer({ axis: 'y', min: 120, max: () => window.innerHeight * 0.6, initial: layout.wave, invert: true, onResize: persistingSetter(root, 'wave', '--wave-height', layout) });
  rightTop.append(parts.schematic, sideResizer, side.root);
  right.append(rightTop, waveResizer, parts.waveform);
  workspace.append(editorPane, editorResizer, right);
  return { root, editorHost, editorMeta, editorFile, selectTab: side.select };
}
