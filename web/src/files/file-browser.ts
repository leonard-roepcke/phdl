import { clear, el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import { closeButton, createModal, type Modal } from '../ui/modal';
import type { PhdlFile } from './store';
import { relativeTime } from './transfer';

export interface FileBrowserActions {
  onOpen(id: string): void;
  onDuplicate(id: string): void;
  onDownload(id: string): void;
  onDelete(id: string): void;
  onNew(): void;
  onImport(): void;
}

export interface FileBrowser {
  modal: Modal;
  show(files: PhdlFile[], activeId: string | null): void;
  refresh(files: PhdlFile[], activeId: string | null): void;
}

function lineCount(source: string): number {
  return source.split('\n').length;
}

function rowAction(markup: string, title: string, action: () => void, danger = false): HTMLElement {
  return el('button', {
    class: `row-action${danger ? ' is-danger' : ''}`,
    title,
    on: { click: (event) => { event.stopPropagation(); action(); } },
  }, [icon(markup)]);
}

export function createFileBrowser(actions: FileBrowserActions): FileBrowser {
  let files: PhdlFile[] = [];
  let activeId: string | null = null;
  const search = el('input', { class: 'browser-search', attrs: { placeholder: 'Search files…', spellcheck: 'false', 'aria-label': 'Search files' } });
  const list = el('div', { class: 'browser-list' });
  const count = el('span', { class: 'browser-count' });
  let modal: Modal | null = null;
  const choose = (action: (id: string) => void, closeAfter: boolean) => (id: string) => {
    if (closeAfter) modal?.close();
    action(id);
  };
  const open = choose(actions.onOpen, true);
  const row = (file: PhdlFile) => el('div', {
    class: `browser-row${file.id === activeId ? ' is-current' : ''}`,
    attrs: { role: 'button', tabindex: '0' },
    on: {
      click: () => open(file.id),
      keydown: (event) => { if (event.key === 'Enter') open(file.id); },
    },
  }, [
    el('span', { class: 'browser-glyph' }, [icon(ICONS.file)]),
    el('div', { class: 'browser-main' }, [
      el('div', { class: 'browser-name' }, [el('span', { text: file.name }), file.id === activeId ? el('span', { class: 'open-badge', text: 'open' }) : null]),
      el('div', { class: 'browser-meta' }, [icon(ICONS.clock), el('span', { text: `${relativeTime(file.modified)} · ${lineCount(file.source)} lines` })]),
    ]),
    el('div', { class: 'browser-actions' }, [
      rowAction(ICONS.duplicate, 'Duplicate', () => choose(actions.onDuplicate, true)(file.id)),
      rowAction(ICONS.download, 'Download', () => actions.onDownload(file.id)),
      rowAction(ICONS.trash, 'Delete', () => actions.onDelete(file.id), true),
    ]),
  ]);
  const render = () => {
    clear(list);
    const query = search.value.trim().toLowerCase();
    const visible = files.filter((file) => file.name.toLowerCase().includes(query));
    count.textContent = `${files.length} ${files.length === 1 ? 'file' : 'files'}`;
    if (visible.length === 0) {
      list.append(el('div', { class: 'browser-empty' }, [
        el('div', { class: 'empty-title', text: files.length === 0 ? 'No files yet' : 'No matching files' }),
        el('div', { class: 'empty-detail', text: files.length === 0 ? 'Create a new file or import a .phdl from disk.' : 'Try a different search.' }),
      ]));
      return;
    }
    visible.forEach((file, i) => {
      const item = row(file);
      item.style.animationDelay = `${Math.min(i, 10) * 15}ms`;
      list.append(item);
    });
  };
  search.addEventListener('input', render);
  search.addEventListener('keydown', (event) => {
    const first = list.querySelector<HTMLElement>('.browser-row');
    if (event.key === 'Enter' && first) first.click();
  });
  const content = [
    el('header', { class: 'modal-head' }, [
      el('div', { class: 'modal-title' }, [icon(ICONS.folder), el('span', { text: 'Your files' }), count]),
      closeButton(() => modal?.close()),
    ]),
    el('div', { class: 'browser-toolbar' }, [
      el('div', { class: 'browser-search-wrap' }, [icon(ICONS.search), search]),
      el('button', { class: 'button ghost bordered', on: { click: () => { modal?.close(); actions.onImport(); } } }, [icon(ICONS.upload), el('span', { text: 'Import' })]),
      el('button', { class: 'button primary', on: { click: () => { modal?.close(); actions.onNew(); } } }, [icon(ICONS.filePlus), el('span', { text: 'New file' })]),
    ]),
    list,
    el('p', { class: 'modal-foot', text: 'Files are stored in this browser. Download a file to keep a copy on disk.' }),
  ];
  modal = createModal('browser-card', content);
  const refresh = (nextFiles: PhdlFile[], nextActive: string | null) => {
    files = nextFiles;
    activeId = nextActive;
    render();
  };
  return {
    modal,
    refresh,
    show(nextFiles, nextActive) {
      search.value = '';
      refresh(nextFiles, nextActive);
      modal?.open();
      requestAnimationFrame(() => search.focus());
    },
  };
}
