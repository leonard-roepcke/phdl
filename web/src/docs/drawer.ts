import { el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import { highlightToHtml } from '../editor/language';
import { DOC_SECTIONS, type DocBlock, type DocSection } from './content';
import type { Example } from '../app/examples';

export interface DrawerCallbacks {
  onTry(code: string): void;
  onCopied(): void;
  onOpenExample(example: Example): void;
}

const EXAMPLES_ID = 'examples';

function exampleNumber(example: Example, index: number): string {
  return /^\d+/.exec(example.id)?.[0] ?? String(index + 1).padStart(2, '0');
}

function exampleCard(example: Example, index: number, callbacks: DrawerCallbacks): HTMLElement {
  const lines = example.source.split('\n').length;
  return el('button', { class: 'example-card', title: 'Open a copy in a new file', on: { click: () => callbacks.onOpenExample(example) } }, [
    el('div', { class: 'example-top' }, [
      el('span', { class: 'example-number', text: example.id === 'starter' ? '★' : exampleNumber(example, index) }),
      el('span', { class: 'example-lines', text: `${lines} lines` }),
    ]),
    el('div', { class: 'example-title', text: example.title }),
    el('div', { class: 'example-text', text: example.description }),
    el('div', { class: 'example-open' }, [el('span', { text: 'Open copy' }), icon(ICONS.arrowRight)]),
  ]);
}

function renderExamples(examples: Example[], callbacks: DrawerCallbacks): HTMLElement {
  return el('section', { class: 'doc-section', attrs: { id: `doc-${EXAMPLES_ID}` } }, [
    el('h3', { text: 'Examples' }),
    el('p', { class: 'doc-lead', text: 'Guided designs, from a single NAND gate to an 8-bit CPU. Each one opens as a copy in a new file, so your own files are never overwritten.' }),
    el('div', { class: 'example-grid' }, examples.map((example, i) => exampleCard(example, i, callbacks))),
  ]);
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

  constructor(callbacks: DrawerCallbacks, examples: Example[]) {
    this.content = el('div', { class: 'docs-content' }, [
      ...DOC_SECTIONS.map((section) => renderSection(section, callbacks)),
      renderExamples(examples, callbacks),
    ]);
    this.navItems = [...DOC_SECTIONS, { id: EXAMPLES_ID, title: 'Examples' }].map((section) =>
      el('button', { class: `docs-nav-item${section.id === EXAMPLES_ID ? ' is-examples' : ''}`, text: section.title, on: { click: () => this.scrollTo(section.id) } }),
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

  openExamples(): void {
    this.open();
    requestAnimationFrame(() => this.scrollTo(EXAMPLES_ID));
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
    const atBottom = this.content.scrollTop + this.content.clientHeight >= this.content.scrollHeight - 4;
    const reached = Math.max(0, sections.findLastIndex((section) => section.offsetTop <= scrollTop));
    const activeIndex = atBottom && this.content.scrollTop > 0 ? sections.length - 1 : reached;
    this.navItems.forEach((item, i) => item.classList.toggle('is-active', i === activeIndex));
  }
}
