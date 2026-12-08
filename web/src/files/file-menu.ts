import { clear, el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import type { SaveState } from './session';
import { FILE_KEYS, LANG_LABEL, fileName, keysOf, langOf, type FileKey, type Project } from './project';
import { relativeTime } from './transfer';

export interface FileMenuActions {
  onNew(): void;
  onBrowse(): void;
  onSave(): void;
  onRename(name: string): void;
  onDuplicate(): void;
  onImport(): void;
  onDownloadFile(): void;
  onDownloadProject(): void;
  onOpen(id: string): void;
  onOpenFile(key: FileKey): void;
}

export interface MenuView {
  project: Project;
  state: SaveState;
  activeKey: FileKey;
  recent: Project[];
}

export interface FileMenu {
  root: HTMLElement;
  update(view: MenuView): void;
  startRename(): void;
}

const STATE_LABEL: Record<SaveState, string> = {
  saved: 'Saved',
  saving: 'Saving…',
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

function shownKeys(project: Project): FileKey[] {
  const own = [...keysOf('design', project.lang), ...keysOf('test', project.lang)];
  return FILE_KEYS.filter((key) => own.includes(key) || project.files[key].trim() !== '');
}

function fileRow(project: Project, key: FileKey, activeKey: FileKey, open: (key: FileKey) => void): HTMLElement {
  const lang = langOf(key);
  const tag = lang ? LANG_LABEL[lang] : 'positions';
  const empty = project.files[key].trim() === '';
  const attrs: Record<string, string> = { 'data-file': key, title: lang ? `Open ${fileName(project.name, key)}` : 'Schematic block positions, saved when you drag blocks' };
  return el('button', {
    class: `menu-row menu-file project-file${key === activeKey ? ' is-current' : ''}${lang ? '' : ' is-static'}${empty ? ' is-empty' : ''}`,
    attrs,
    on: { click: () => (lang ? open(key) : undefined) },
  }, [icon(ICONS.file), el('span', { class: 'menu-row-label', text: fileName(project.name, key) }), el('span', { class: 'file-lang', text: tag })]);
}

function recentRow(project: Project, current: Project, open: (id: string) => void): HTMLElement {
  return el('button', {
    class: `menu-row menu-file${project.id === current.id ? ' is-current' : ''}`,
    on: { click: () => open(project.id) },
  }, [icon(ICONS.folder), el('span', { class: 'menu-row-label', text: project.name }), el('span', { class: 'menu-time', text: relativeTime(project.modified) })]);
}

function renameInput(nameButton: HTMLElement, onRename: (name: string) => void): void {
  const input = el('input', { class: 'file-name-input', attrs: { value: nameButton.textContent ?? '', spellcheck: 'false', 'aria-label': 'Project name' } });
  let done = false;
  const commit = (keep: boolean) => {
    if (done) return;
    done = true;
    const value = input.value.trim();
    input.replaceWith(nameButton);
    if (keep && value) onRename(value);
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
}

export function createFileMenu(actions: FileMenuActions): FileMenu {
  const root = el('div', { class: 'file-switcher' });
  const nameButton = el('button', { class: 'file-name', title: 'Rename (F2)' });
  const stateBadge = el('span', { class: 'save-state' });
  const fileList = el('div', { class: 'menu-recent project-files' });
  const recentList = el('div', { class: 'menu-recent' });
  const trigger = el('button', { class: 'file-trigger', title: 'Project menu', attrs: { 'aria-haspopup': 'menu' } }, [icon(ICONS.chevronDown, 'icon chevron')]);
  const close = () => root.classList.remove('is-open');
  const run = (action: () => void) => () => { close(); action(); };
  const startRename = () => renameInput(nameButton, actions.onRename);
  const menu = el('div', { class: 'menu file-menu', attrs: { role: 'menu' } }, [
    el('div', { class: 'menu-heading', text: 'Files in this project' }),
    fileList,
    el('div', { class: 'menu-divider' }),
    actionItem(ICONS.filePlus, 'New project', ['Alt', 'N'], run(actions.onNew)),
    actionItem(ICONS.folder, 'Open…', ['Ctrl', 'O'], run(actions.onBrowse)),
    actionItem(ICONS.save, 'Save', ['Ctrl', 'S'], run(actions.onSave)),
    actionItem(ICONS.pencil, 'Rename', ['F2'], run(startRename)),
    actionItem(ICONS.duplicate, 'Duplicate', [], run(actions.onDuplicate)),
    el('div', { class: 'menu-divider' }),
    actionItem(ICONS.upload, 'Import files…', [], run(actions.onImport)),
    actionItem(ICONS.download, 'Download this file', [], run(actions.onDownloadFile)),
    actionItem(ICONS.download, 'Download project (.zip)', [], run(actions.onDownloadProject)),
    el('div', { class: 'menu-divider' }),
    el('div', { class: 'menu-heading', text: 'Recent projects' }),
    recentList,
    el('button', { class: 'menu-row menu-browse', on: { click: run(actions.onBrowse) } }, [el('span', { class: 'menu-row-label', text: 'Browse all projects' }), icon(ICONS.arrowRight)]),
  ]);
  nameButton.addEventListener('click', startRename);
  trigger.addEventListener('click', () => root.classList.toggle('is-open'));
  document.addEventListener('pointerdown', (event) => {
    if (!root.contains(event.target as Node)) close();
  });
  root.append(el('span', { class: 'file-glyph' }, [icon(ICONS.folder)]), nameButton, stateBadge, trigger, menu);
  const update = (view: MenuView) => {
    nameButton.textContent = view.project.name;
    nameButton.title = `Project ${view.project.name} · click to rename (F2)`;
    stateBadge.className = `save-state is-${view.state}`;
    stateBadge.textContent = STATE_LABEL[view.state];
    stateBadge.title = view.state === 'draft' ? 'This project is not in your library yet. Press Ctrl+S to keep it.' : 'Changes are saved automatically in this browser';
    clear(fileList);
    shownKeys(view.project).forEach((key) => fileList.append(fileRow(view.project, key, view.activeKey, (target) => { close(); actions.onOpenFile(target); })));
    clear(recentList);
    const recent = view.recent.slice(0, RECENT_LIMIT);
    if (recent.length === 0) recentList.append(el('div', { class: 'menu-empty', text: 'No saved projects yet' }));
    recent.forEach((project) => recentList.append(recentRow(project, view.project, run(() => actions.onOpen(project.id)))));
  };
  return { root, update, startRename };
}
