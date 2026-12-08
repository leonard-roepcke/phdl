import { el, icon } from '../util/dom';
import { createResizer } from '../ui/resizer';
import { ICONS } from '../ui/icons';
import { loadLayout, saveLayout } from './storage';
import { PANE_NAMES, type PaneName, type PaneVisibility } from './pane-visibility';

export interface ShellParts {
  editorHead: HTMLElement;
  topbar: HTMLElement;
  schematic: HTMLElement;
  waveform: HTMLElement;
  statusbar: HTMLElement;
  onHidePane(pane: PaneName): void;
}

export interface Shell {
  root: HTMLElement;
  editorHost: HTMLElement;
  editorPane: HTMLElement;
  setPanes(visibility: PaneVisibility): void;
}

const DEFAULTS = {
  editor: Math.round(Math.min(520, Math.max(380, window.innerWidth * 0.32))),
  editorHeight: Math.round(Math.min(420, Math.max(220, window.innerHeight * 0.34))),
  wave: Math.round(Math.min(260, Math.max(180, window.innerHeight * 0.24))),
};

const HIDE_TITLES: Record<PaneName, string> = {
  code: 'Hide code',
  schematic: 'Hide schematic',
  waveform: 'Hide waveform',
};

function persistingSetter(root: HTMLElement, key: keyof typeof DEFAULTS, cssVar: string, layout: Record<string, number>) {
  return (size: number) => {
    root.style.setProperty(cssVar, `${size}px`);
    layout[key] = size;
    saveLayout(layout);
  };
}

function collapseButton(pane: PaneName, onHide: (pane: PaneName) => void): HTMLElement {
  return el('button', {
    class: `icon-button sm pane-collapse pane-collapse-${pane}`,
    title: HIDE_TITLES[pane],
    attrs: { 'aria-label': HIDE_TITLES[pane] },
    on: { click: () => onHide(pane) },
  }, [icon(ICONS.collapse)]);
}

function addCollapseButtons(parts: ShellParts): void {
  const slots: Record<PaneName, Element> = {
    code: parts.editorHead.querySelector('.panel-actions') ?? parts.editorHead,
    schematic: parts.schematic.querySelector('.schematic-top') ?? parts.schematic,
    waveform: parts.waveform.querySelector('.panel-actions') ?? parts.waveform,
  };
  for (const pane of PANE_NAMES) slots[pane].append(collapseButton(pane, parts.onHidePane));
}

function applyPanes(workspace: HTMLElement, visibility: PaneVisibility): void {
  for (const pane of PANE_NAMES) workspace.classList.toggle(`hide-${pane}`, !visibility[pane]);
  workspace.classList.toggle('hide-right', !visibility.schematic && !visibility.waveform);
}

export function createShell(parts: ShellParts): Shell {
  const layout = { ...DEFAULTS, ...loadLayout() };
  const editorHost = el('div', { class: 'editor-host' });
  const editorPane = el('section', { class: 'panel editor-pane' }, [
    parts.editorHead,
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
  waveResizer.classList.add('wave-resizer');
  addCollapseButtons(parts);
  right.append(parts.schematic, waveResizer, parts.waveform);
  workspace.append(editorPane, editorResizer, editorResizerStacked, right);
  return { root, editorHost, editorPane, setPanes: (visibility) => applyPanes(workspace, visibility) };
}
