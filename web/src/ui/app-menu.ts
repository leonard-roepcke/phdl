import { el, icon } from '../util/dom';
import { ICONS } from './icons';

interface EntryBase {
  id: string;
  label: string;
  markup: string;
  keys?: string[];
  title?: string;
}

export interface ActionEntry extends EntryBase {
  kind: 'action';
  run(): void;
}

export interface LinkEntry extends EntryBase {
  kind: 'link';
  href: string;
}

export interface ToggleEntry extends EntryBase {
  kind: 'toggle';
  toggle(): void;
}

export interface ChoiceEntry extends EntryBase {
  kind: 'choice';
  options: { value: string; label: string }[];
  choose(value: string): void;
  limit: { before: string; after: string; option: string; change(limit: number): void };
}

type RowEntry = ActionEntry | LinkEntry | ToggleEntry;

export type MenuEntry = RowEntry | ChoiceEntry;

export interface MenuSection {
  title: string;
  entries: MenuEntry[];
}

export interface AppMenu {
  root: HTMLElement;
  readonly isOpen: boolean;
  open(): void;
  close(): void;
  setChecked(id: string, checked: boolean): void;
  setChoice(id: string, value: string, limit: number): void;
  setDisabled(id: string, disabled: boolean): void;
}

function keyHints(keys: string[] | undefined): HTMLElement | null {
  if (!keys || keys.length === 0) return null;
  return el('span', { class: 'menu-keys' }, keys.map((key) => el('kbd', { text: key })));
}

function entryChildren(entry: RowEntry): HTMLElement[] {
  const children = [icon(entry.markup), el('span', { class: 'menu-row-label', text: entry.label })];
  const keys = keyHints(entry.keys);
  if (keys) children.push(keys);
  if (entry.kind === 'toggle') children.push(el('span', { class: 'menu-switch', attrs: { 'aria-hidden': 'true' } }));
  return children;
}

function choiceElement(entry: ChoiceEntry): HTMLElement {
  const select = el('select', { class: 'menu-field', attrs: { 'data-entry': entry.id, 'aria-label': entry.label } }, entry.options.map((option) => el('option', { text: option.label, attrs: { value: option.value } })));
  const limit = el('input', { class: 'menu-field menu-limit', attrs: { type: 'number', min: '0', step: '10', 'aria-label': `${entry.label}: ${entry.limit.before} (${entry.limit.after})` } });
  select.addEventListener('change', () => entry.choose(select.value));
  limit.addEventListener('change', () => entry.limit.change(limit.value === '' ? Number.NaN : Number(limit.value)));
  return el('div', { class: 'menu-choice', title: entry.title, attrs: { 'data-limit-option': entry.limit.option } }, [
    el('div', { class: 'menu-row is-choice' }, [icon(entry.markup), el('span', { class: 'menu-row-label', text: entry.label }), select]),
    el('label', { class: 'menu-row is-choice menu-limit-row' }, [el('span', { class: 'menu-row-label', text: entry.limit.before }), limit, el('span', { text: entry.limit.after })]),
  ]);
}

function showChoice(select: HTMLSelectElement | null, value: string, limit: number): void {
  const choice = select?.closest<HTMLElement>('.menu-choice');
  const field = choice?.querySelector<HTMLInputElement>('.menu-limit');
  if (!select || !choice || !field) return;
  select.value = value;
  field.value = String(limit);
  choice.classList.toggle('has-limit', value === choice.dataset.limitOption);
}

function entryElement(entry: RowEntry, close: () => void): HTMLElement {
  const props = { class: `menu-row app-menu-${entry.id}`, title: entry.title, attrs: { role: entry.kind === 'toggle' ? 'menuitemcheckbox' : 'menuitem', tabindex: '-1', 'data-entry': entry.id } };
  if (entry.kind === 'link') {
    const link = el('a', { ...props, attrs: { ...props.attrs, href: entry.href, target: '_blank', rel: 'noopener' } }, entryChildren(entry));
    link.addEventListener('click', close);
    return link;
  }
  const button = el('button', props, entryChildren(entry));
  if (entry.kind === 'toggle') button.setAttribute('aria-checked', 'false');
  button.addEventListener('click', () => {
    if (button.getAttribute('aria-disabled') === 'true') return;
    if (entry.kind === 'toggle') entry.toggle();
    else {
      close();
      entry.run();
    }
  });
  return button;
}

function sectionElements(section: MenuSection, close: () => void): HTMLElement[] {
  return [
    el('div', { class: 'menu-heading', text: section.title, attrs: { role: 'presentation' } }),
    ...section.entries.map((entry) => (entry.kind === 'choice' ? choiceElement(entry) : entryElement(entry, close))),
  ];
}

function focusables(menu: HTMLElement): HTMLElement[] {
  return [...menu.querySelectorAll<HTMLElement>('[data-entry]:not([aria-disabled="true"])')];
}

function moveFocus(menu: HTMLElement, key: string): boolean {
  const items = focusables(menu);
  if (items.length === 0) return false;
  const current = items.indexOf(document.activeElement as HTMLElement);
  const targets: Record<string, number> = {
    ArrowDown: (current + 1) % items.length,
    ArrowUp: (current - 1 + items.length) % items.length,
    Home: 0,
    End: items.length - 1,
  };
  if (!(key in targets)) return false;
  items[targets[key]].focus();
  return true;
}

export function createAppMenu(sections: MenuSection[]): AppMenu {
  const root = el('div', { class: 'app-menu' });
  const trigger = el('button', { class: 'icon-button app-menu-trigger', title: 'Menu', attrs: { 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': 'Menu' } }, [icon(ICONS.menu)]);
  const menu = el('div', { class: 'menu app-menu-list', attrs: { role: 'menu', 'aria-label': 'Menu' } });
  const placeList = () => {
    const box = trigger.getBoundingClientRect();
    menu.style.top = `${Math.round(box.bottom + 6)}px`;
    menu.style.right = `${Math.round(Math.max(8, window.innerWidth - box.right))}px`;
  };
  const setOpen = (open: boolean) => {
    if (open) placeList();
    root.classList.toggle('is-open', open);
    trigger.setAttribute('aria-expanded', String(open));
  };
  const close = () => {
    const hadFocus = menu.contains(document.activeElement);
    setOpen(false);
    if (hadFocus) trigger.focus();
  };
  const open = () => {
    setOpen(true);
    focusables(menu)[0]?.focus();
  };
  sections.forEach((section, i) => {
    if (i > 0) menu.append(el('div', { class: 'menu-divider', attrs: { role: 'separator' } }));
    menu.append(...sectionElements(section, close));
  });
  trigger.addEventListener('click', () => (root.classList.contains('is-open') ? close() : open()));
  root.addEventListener('keydown', (event) => onMenuKey(event, { menu, isOpen: () => root.classList.contains('is-open'), open, close }));
  window.addEventListener('resize', placeList);
  document.addEventListener('pointerdown', (event) => {
    if (!root.contains(event.target as Node)) setOpen(false);
  });
  menu.addEventListener('focusout', (event) => {
    if (event.relatedTarget && !root.contains(event.relatedTarget as Node)) setOpen(false);
  });
  root.append(trigger, menu);
  const entry = (id: string) => menu.querySelector<HTMLElement>(`[data-entry="${id}"]`);
  return {
    root,
    get isOpen() {
      return root.classList.contains('is-open');
    },
    open,
    close,
    setChecked: (id, checked) => entry(id)?.setAttribute('aria-checked', String(checked)),
    setChoice: (id, value, limit) => showChoice(menu.querySelector<HTMLSelectElement>(`select[data-entry="${id}"]`), value, limit),
    setDisabled: (id, disabled) => entry(id)?.setAttribute('aria-disabled', String(disabled)),
  };
}

interface MenuKeyContext {
  menu: HTMLElement;
  isOpen(): boolean;
  open(): void;
  close(): void;
}

function onMenuKey(event: KeyboardEvent, context: MenuKeyContext): void {
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  if (!context.isOpen()) {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    context.open();
    return;
  }
  event.stopPropagation();
  if (event.key === 'Escape') {
    event.preventDefault();
    context.close();
    return;
  }
  if (event.target instanceof HTMLInputElement) return;
  if (moveFocus(context.menu, event.key)) event.preventDefault();
}
