import { clear, el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import { closeButton, createModal, type Modal } from '../ui/modal';
import { FILE_KEYS, LANG_LABEL, type Project } from './project';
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
  show(projects: Project[], activeId: string | null): void;
  refresh(projects: Project[], activeId: string | null): void;
}

function summary(project: Project): string {
  const count = FILE_KEYS.filter((key) => project.files[key].trim() !== '').length;
  return `${relativeTime(project.modified)} · ${LANG_LABEL[project.lang]} · ${count} ${count === 1 ? 'file' : 'files'}`;
}

function rowAction(markup: string, title: string, action: () => void, danger = false): HTMLElement {
  return el('button', {
    class: `row-action${danger ? ' is-danger' : ''}`,
    title,
    on: { click: (event) => { event.stopPropagation(); action(); } },
  }, [icon(markup)]);
}

export function createFileBrowser(actions: FileBrowserActions): FileBrowser {
  let projects: Project[] = [];
  let activeId: string | null = null;
  const search = el('input', { class: 'browser-search', attrs: { placeholder: 'Search projects…', spellcheck: 'false', 'aria-label': 'Search projects' } });
  const list = el('div', { class: 'browser-list' });
  const count = el('span', { class: 'browser-count' });
  let modal: Modal | null = null;
  const choose = (action: (id: string) => void, closeAfter: boolean) => (id: string) => {
    if (closeAfter) modal?.close();
    action(id);
  };
  const open = choose(actions.onOpen, true);
  const row = (project: Project) => el('div', {
    class: `browser-row${project.id === activeId ? ' is-current' : ''}`,
    attrs: { role: 'button', tabindex: '0' },
    on: {
      click: () => open(project.id),
      keydown: (event) => { if (event.key === 'Enter') open(project.id); },
    },
  }, [
    el('span', { class: 'browser-glyph' }, [icon(ICONS.folder)]),
    el('div', { class: 'browser-main' }, [
      el('div', { class: 'browser-name' }, [el('span', { text: project.name }), project.id === activeId ? el('span', { class: 'open-badge', text: 'open' }) : null]),
      el('div', { class: 'browser-meta' }, [icon(ICONS.clock), el('span', { text: summary(project) })]),
    ]),
    el('div', { class: 'browser-actions' }, [
      rowAction(ICONS.duplicate, 'Duplicate', () => choose(actions.onDuplicate, true)(project.id)),
      rowAction(ICONS.download, 'Download', () => actions.onDownload(project.id)),
      rowAction(ICONS.trash, 'Delete', () => actions.onDelete(project.id), true),
    ]),
  ]);
  const render = () => {
    clear(list);
    const query = search.value.trim().toLowerCase();
    const visible = projects.filter((project) => project.name.toLowerCase().includes(query));
    count.textContent = `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`;
    if (visible.length === 0) {
      list.append(el('div', { class: 'browser-empty' }, [
        el('div', { class: 'empty-title', text: projects.length === 0 ? 'No projects yet' : 'No matching projects' }),
        el('div', { class: 'empty-detail', text: projects.length === 0 ? 'Create a new project or import .phdl, .hdl or .vhd files from disk.' : 'Try a different search.' }),
      ]));
      return;
    }
    visible.forEach((project, i) => {
      const item = row(project);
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
      el('div', { class: 'modal-title' }, [icon(ICONS.folder), el('span', { text: 'Your projects' }), count]),
      closeButton(() => modal?.close()),
    ]),
    el('div', { class: 'browser-toolbar' }, [
      el('div', { class: 'browser-search-wrap' }, [icon(ICONS.search), search]),
      el('button', { class: 'button ghost bordered', on: { click: () => { modal?.close(); actions.onImport(); } } }, [icon(ICONS.upload), el('span', { text: 'Import' })]),
      el('button', { class: 'button primary', on: { click: () => { modal?.close(); actions.onNew(); } } }, [icon(ICONS.filePlus), el('span', { text: 'New project' })]),
    ]),
    list,
    el('p', { class: 'modal-foot', text: 'Projects are stored in this browser. Download a project as .zip to keep a copy on disk.' }),
  ];
  modal = createModal('browser-card', content);
  const refresh = (nextProjects: Project[], nextActive: string | null) => {
    projects = nextProjects;
    activeId = nextActive;
    render();
  };
  return {
    modal,
    refresh,
    show(nextProjects, nextActive) {
      search.value = '';
      refresh(nextProjects, nextActive);
      modal?.open();
      requestAnimationFrame(() => search.focus());
    },
  };
}
