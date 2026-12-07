import { el, icon } from '../util/dom';
import { ICONS } from './icons';
import type { EditorTab } from '../files/pairs';

export type TabTone = 'idle' | 'ok' | 'error';

export interface EditorTabs {
  root: HTMLElement;
  setNames(design: string, test: string): void;
  setActive(tab: EditorTab): void;
  setBadge(tab: EditorTab, text: string, tone: TabTone): void;
  setVim(mode: string | null): void;
}

export interface EditorTabCallbacks {
  onSelect(tab: EditorTab): void;
  onRun(): void;
}

function tabButton(markup: string, onClick: () => void): { button: HTMLButtonElement; name: HTMLElement; badge: HTMLElement } {
  const name = el('span', { class: 'tab-name' });
  const badge = el('span', { class: 'tab-badge' });
  const button = el('button', { class: 'editor-tab', attrs: { role: 'tab' }, on: { click: onClick } }, [icon(markup), name, badge]);
  return { button, name, badge };
}

export function createEditorTabs(callbacks: EditorTabCallbacks): EditorTabs {
  const tabs = {
    design: tabButton(ICONS.file, () => callbacks.onSelect('design')),
    test: tabButton(ICONS.check, () => callbacks.onSelect('test')),
  };
  tabs.design.name.textContent = 'Design';
  tabs.test.name.textContent = 'Tests';
  const runLabel = el('span', { class: 'run-file-label', text: 'Compile' });
  const runButton = el('button', { class: 'run-file', title: 'Ctrl+Enter', on: { click: callbacks.onRun } }, [icon(ICONS.play), runLabel, el('kbd', { text: 'Ctrl ↵' })]);
  const vimBadge = el('span', { class: 'vim-mode' });
  const root = el('header', { class: 'panel-header editor-head' }, [
    el('div', { class: 'editor-tabs', attrs: { role: 'tablist' } }, [tabs.design.button, tabs.test.button]),
    el('div', { class: 'panel-actions' }, [vimBadge, runButton]),
  ]);
  return {
    root,
    setNames(design, test) {
      tabs.design.button.title = `${design} (H in Vim)`;
      tabs.test.button.title = `${test} — tests for this design (L in Vim)`;
    },
    setActive(tab) {
      tabs.design.button.classList.toggle('is-active', tab === 'design');
      tabs.test.button.classList.toggle('is-active', tab === 'test');
      runLabel.textContent = tab === 'test' ? 'Run tests' : 'Compile';
    },
    setBadge(tab, text, tone) {
      const badge = tabs[tab].badge;
      badge.textContent = text;
      badge.className = `tab-badge is-${tone}`;
    },
    setVim(mode) {
      vimBadge.textContent = mode ?? '';
      vimBadge.className = `vim-mode${mode ? ` is-visible is-${mode.toLowerCase()}` : ''}`;
    },
  };
}
