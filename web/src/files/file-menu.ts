import { clear, el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import type { SaveState } from './session';
import type { PhdlFile } from './store';
import { relativeTime } from './transfer';

export interface FileMenuActions {
  onNew(): void;
  onNewTest(): void;
  onBrowse(): void;
  onSave(): void;
  onRename(name: string): void;
  onDuplicate(): void;
  onImport(): void;
  onExport(): void;
  onOpen(id: string): void;
}

export interface FileMenu {
  root: HTMLElement;
  update(name: string, state: SaveState, files: PhdlFile[], activeId: string | null): void;
  startRename(): void;
}

const STATE_LABEL: Record<SaveState, string> = {
  saved: 'Saved',
  saving: 'Saving…',
  unsaved: 'Unsaved',
  draft: 'Not saved',
};

const RECENT_LIMIT = 5;

function shortcut(keys: string[]): HTMLElement {
  return el('span', { class: 'menu-keys' }, keys.map((key) => el('kbd', { text: key })));
}

function actionItem(markup: string, label: string, keys: string[], action: () => void): HTMLElement {
  return el('button', { class: 'menu-row', attrs: { role: 'menuitem' }, on: { click: action } }, [
    icon(markup),
    el('span', { class: 'menu-row-label', text: label }),
    keys.length > 0 ? shortcut(keys) : null,
  ]);
}

function stem(name: string): string {
  return name.replace(/\.phdl$/, '');
}

export function createFileMenu(actions: FileMenuActions): FileMenu {
  const root = el('div', { class: 'file-switcher' });
  const nameButton = el('button', { class: 'file-name', title: 'Rename (F2)' });
  const stateBadge = el('span', { class: 'save-state' });
  const recentList = el('div', { class: 'menu-recent' });
  const trigger = el('button', { class: 'file-trigger', title: 'File menu', attrs: { 'aria-haspopup': 'menu' } }, [icon(ICONS.chevronDown, 'icon chevron')]);
  const close = () => root.classList.remove('is-open');
  const run = (action: () => void) => () => { close(); action(); };
  const menu = el('div', { class: 'menu file-menu', attrs: { role: 'menu' } }, [
    actionItem(ICONS.filePlus, 'New file', ['Alt', 'N'], run(actions.onNew)),
    actionItem(ICONS.check, 'New test file', [], run(actions.onNewTest)),
    actionItem(ICONS.folder, 'Open…', ['Ctrl', 'O'], run(actions.onBrowse)),
    actionItem(ICONS.save, 'Save', ['Ctrl', 'S'], run(actions.onSave)),
    actionItem(ICONS.pencil, 'Rename', ['F2'], run(() => startRename())),
    actionItem(ICONS.duplicate, 'Duplicate', [], run(actions.onDuplicate)),
    el('div', { class: 'menu-divider' }),
    actionItem(ICONS.upload, 'Import .phdl…', [], run(actions.onImport)),
    actionItem(ICONS.download, 'Download .phdl', [], run(actions.onExport)),
    el('div', { class: 'menu-divider' }),
    el('div', { class: 'menu-heading', text: 'Recent' }),
    recentList,
    el('button', { class: 'menu-row menu-browse', on: { click: run(actions.onBrowse) } }, [el('span', { class: 'menu-row-label', text: 'Browse all files' }), icon(ICONS.arrowRight)]),
  ]);
  const startRename = () => {
    const input = el('input', { class: 'file-name-input', attrs: { value: stem(nameButton.textContent ?? ''), spellcheck: 'false', 'aria-label': 'File name' } });
    let done = false;
    const commit = (keep: boolean) => {
      if (done) return;
      done = true;
      const value = input.value.trim();
      input.replaceWith(nameButton);
      if (keep && value) actions.onRename(value);
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') commit(true);
      if (event.key === 'Escape') commit(false);
      event.stopPropagation();
    });
    input.addEventListener('blur', () => commit(true));
    nameButton.replaceWith(input);
    input.focus();
    input.select();
  };
  nameButton.addEventListener('click', startRename);
  trigger.addEventListener('click', () => root.classList.toggle('is-open'));
  document.addEventListener('pointerdown', (event) => {
    if (!root.contains(event.target as Node)) close();
  });
  root.append(el('span', { class: 'file-glyph' }, [icon(ICONS.file)]), nameButton, stateBadge, trigger, menu);
  const renderRecent = (files: PhdlFile[], activeId: string | null) => {
    clear(recentList);
    const recent = files.slice(0, RECENT_LIMIT);
    if (recent.length === 0) recentList.append(el('div', { class: 'menu-empty', text: 'No saved files yet' }));
    recent.forEach((file) => recentList.append(el('button', {
      class: `menu-row menu-file${file.id === activeId ? ' is-current' : ''}`,
      on: { click: run(() => actions.onOpen(file.id)) },
    }, [icon(ICONS.file), el('span', { class: 'menu-row-label', text: file.name }), el('span', { class: 'menu-time', text: relativeTime(file.modified) })])));
  };
  return {
    root,
    update(name, state, files, activeId) {
      nameButton.textContent = name;
      stateBadge.className = `save-state is-${state}`;
      stateBadge.textContent = STATE_LABEL[state];
      stateBadge.title = state === 'draft' ? 'This file is not in your library yet. Press Ctrl+S to keep it.' : 'Changes are saved automatically in this browser';
      renderRecent(files, activeId);
    },
    startRename,
  };
}
