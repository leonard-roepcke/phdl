import { el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import { highlightToHtml } from '../editor/language';
import { DOC_SECTIONS, type DocBlock, type DocSection } from './content';

export interface DrawerCallbacks {
  onTry(code: string): void;
  onCopied(): void;
}

function codeBlock(code: string, runnable: boolean, callbacks: DrawerCallbacks): HTMLElement {
  const copyButton = el('button', { class: 'snippet-button', title: 'Copy snippet' }, [icon(ICONS.copy), el('span', { text: 'Copy' })]);
  copyButton.addEventListener('click', () => {
    void navigator.clipboard?.writeText(code);
    copyButton.classList.add('is-done');
    copyButton.replaceChildren(icon(ICONS.check), el('span', { text: 'Copied' }));
    callbacks.onCopied();
    setTimeout(() => {
      copyButton.classList.remove('is-done');
      copyButton.replaceChildren(icon(ICONS.copy), el('span', { text: 'Copy' }));
    }, 1400);
  });
  const tryButton = runnable
    ? el('button', { class: 'snippet-button is-accent', title: 'Load into the editor', on: { click: () => callbacks.onTry(code) } }, [icon(ICONS.arrowRight), el('span', { text: 'Try it' })])
    : null;
  return el('div', { class: 'snippet' }, [
    el('pre', { class: 'snippet-code', html: highlightToHtml(code) }),
    el('div', { class: 'snippet-actions' }, [tryButton, copyButton]),
  ]);
}

function tableBlock(rows: [string, string][]): HTMLElement {
  return el('div', { class: 'doc-table' }, rows.map(([syntax, meaning]) =>
    el('div', { class: 'doc-row' }, [el('code', { text: syntax }), el('span', { text: meaning })]),
  ));
}

function renderBlock(block: DocBlock, callbacks: DrawerCallbacks): HTMLElement {
  if (block.type === 'text') return el('p', { class: 'doc-text', html: block.html });
  if (block.type === 'table') return tableBlock(block.rows);
  return codeBlock(block.code, block.runnable ?? false, callbacks);
}

function renderSection(section: DocSection, callbacks: DrawerCallbacks): HTMLElement {
  return el('section', { class: 'doc-section', attrs: { id: `doc-${section.id}` } }, [
    el('h3', { text: section.title }),
    el('p', { class: 'doc-lead', text: section.lead }),
    ...section.blocks.map((block) => renderBlock(block, callbacks)),
  ]);
}

export class DocsDrawer {
  readonly root: HTMLElement;
  private readonly content: HTMLElement;
  private readonly navItems: HTMLElement[];

  constructor(callbacks: DrawerCallbacks) {
    this.content = el('div', { class: 'docs-content' }, DOC_SECTIONS.map((section) => renderSection(section, callbacks)));
    this.navItems = DOC_SECTIONS.map((section) =>
      el('button', { class: 'docs-nav-item', text: section.title, on: { click: () => this.scrollTo(section.id) } }),
    );
    this.content.addEventListener('scroll', () => this.syncNav());
    this.root = el('aside', { class: 'drawer docs-drawer', attrs: { 'aria-label': 'Language reference' } }, [
      el('header', { class: 'drawer-head' }, [
        el('div', {}, [
          el('div', { class: 'drawer-kicker', text: 'Learn' }),
          el('h2', { text: 'phdl language reference' }),
        ]),
        el('button', { class: 'icon-button', title: 'Close (Esc)', on: { click: () => this.close() } }, [icon(ICONS.close)]),
      ]),
      el('div', { class: 'docs-body' }, [el('nav', { class: 'docs-nav' }, this.navItems), this.content]),
    ]);
    this.syncNav();
  }

  get isOpen(): boolean {
    return this.root.classList.contains('is-open');
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(): void {
    this.root.classList.add('is-open');
    document.body.classList.add('drawer-open');
    requestAnimationFrame(() => this.syncNav());
  }

  close(): void {
    this.root.classList.remove('is-open');
    document.body.classList.remove('drawer-open');
  }

  private scrollTo(id: string): void {
    const target = this.content.querySelector<HTMLElement>(`#doc-${id}`);
    if (target) this.content.scrollTo({ top: target.offsetTop - 8, behavior: 'smooth' });
  }

  private syncNav(): void {
    const sections = [...this.content.querySelectorAll<HTMLElement>('.doc-section')];
    const scrollTop = this.content.scrollTop + 40;
    const activeIndex = Math.max(0, sections.findLastIndex((section) => section.offsetTop <= scrollTop));
    this.navItems.forEach((item, i) => item.classList.toggle('is-active', i === activeIndex));
  }
}
