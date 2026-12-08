import { el, icon } from '../util/dom';
import { ICONS } from './icons';
import { LANGS, LANG_LABEL, type EditorTab, type Lang } from '../files/project';

export type TabTone = 'idle' | 'ok' | 'error';

export interface EditorTabs {
  root: HTMLElement;
  setNames(names: Record<EditorTab, string>): void;
  setTabs(visible: EditorTab[]): void;
  setActive(tab: EditorTab): void;
  setBadge(tab: EditorTab, text: string, tone: TabTone): void;
  setVim(mode: string | null): void;
  setLang(lang: Lang): void;
}

export interface EditorTabCallbacks {
  onSelect(tab: EditorTab): void;
  onRun(): void;
  onLang(lang: Lang): void;
}

const TAB_HINT: Record<EditorTab, string> = {
  design: 'the design (H in Vim)',
  test: 'tests for this design (L in Vim)',
  compare: 'expected values for the test script',
};

function tabButton(markup: string, onClick: () => void): { button: HTMLButtonElement; name: HTMLElement; badge: HTMLElement } {
  const name = el('span', { class: 'tab-name' });
  const badge = el('span', { class: 'tab-badge' });
  const button = el('button', { class: 'editor-tab', attrs: { role: 'tab' }, on: { click: onClick } }, [icon(markup), name, badge]);
  return { button, name, badge };
}

function langSwitch(onLang: (lang: Lang) => void): { root: HTMLElement; buttons: Map<Lang, HTMLButtonElement> } {
  const buttons = new Map(LANGS.map((lang) => [lang, el('button', {
    class: 'lang-option',
    title: `Write this project in ${LANG_LABEL[lang]} (Alt+L cycles)`,
    attrs: { 'data-lang': lang, role: 'radio' },
    text: LANG_LABEL[lang],
    on: { click: () => onLang(lang) },
  })]));
  return { root: el('div', { class: 'lang-switch', attrs: { role: 'radiogroup', 'aria-label': 'Language' } }, [...buttons.values()]), buttons };
}

export function createEditorTabs(callbacks: EditorTabCallbacks): EditorTabs {
  const tabs: Record<EditorTab, ReturnType<typeof tabButton>> = {
    design: tabButton(ICONS.file, () => callbacks.onSelect('design')),
    test: tabButton(ICONS.check, () => callbacks.onSelect('test')),
    compare: tabButton(ICONS.layers, () => callbacks.onSelect('compare')),
  };
  Object.entries(tabs).forEach(([tab, parts]) => parts.button.setAttribute('data-tab', tab));
  const runLabel = el('span', { class: 'run-file-label', text: 'Compile' });
  const runButton = el('button', { class: 'run-file', title: 'Ctrl+Enter', on: { click: callbacks.onRun } }, [icon(ICONS.play), runLabel, el('kbd', { text: 'Ctrl ↵' })]);
  const vimBadge = el('span', { class: 'vim-mode' });
  const languages = langSwitch(callbacks.onLang);
  const root = el('header', { class: 'panel-header editor-head' }, [
    el('div', { class: 'editor-tabs', attrs: { role: 'tablist' } }, [tabs.design.button, tabs.test.button, tabs.compare.button]),
    el('div', { class: 'panel-actions' }, [vimBadge, languages.root, runButton]),
  ]);
  return {
    root,
    setNames(names) {
      (Object.keys(tabs) as EditorTab[]).forEach((tab) => {
        tabs[tab].name.textContent = names[tab];
        tabs[tab].button.title = `${names[tab]} — ${TAB_HINT[tab]}`;
      });
    },
    setTabs(visible) {
      (Object.keys(tabs) as EditorTab[]).forEach((tab) => tabs[tab].button.classList.toggle('is-hidden', !visible.includes(tab)));
    },
    setActive(tab) {
      (Object.keys(tabs) as EditorTab[]).forEach((candidate) => tabs[candidate].button.classList.toggle('is-active', candidate === tab));
      runLabel.textContent = tab === 'design' ? 'Compile' : 'Run tests';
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
    setLang(lang) {
      languages.buttons.forEach((button, candidate) => {
        button.classList.toggle('is-active', candidate === lang);
        button.setAttribute('aria-checked', String(candidate === lang));
      });
    },
  };
}
