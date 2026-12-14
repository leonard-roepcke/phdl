import { el, icon } from '../util/dom';
import { highlightToHtml } from '../editor/language';
import { ICONS, LOGO_MARK } from './icons';
import { createModal, type Modal } from './modal';

const PREVIEW = `chip Add[N=8](a[N], b[N], cin) -> (sum[N], cout):
    carry = cin
    for i in range(N):
        sum[i], carry = FullAdder(a[i], b[i], carry)
    cout = carry

chip Counter(en) -> count[16]:
    count = reg(count + 1, en=en)`;

const FEATURES: [string, string, string][] = [
  [ICONS.chip, 'Write', 'Python-style chips with generics, loops and registers. Everything lowers to NAND-level gates.'],
  [ICONS.layers, 'See', 'A live schematic for every level of the hierarchy. Wires glow as signals flip.'],
  [ICONS.bolt, 'Run', 'A levelized WebAssembly simulator runs your CPU at millions of cycles per second.'],
];

function traceDecoration(): HTMLElement {
  const rows = [
    'M0 30 H60 V10 H140 V30 H200 V10 H320 V30 H380 V10 H460 V30 H520 V10 H600',
    'M0 70 H100 V50 H180 V70 H300 V50 H340 V70 H420 V50 H560 V70 H600',
    'M0 110 H40 V90 H120 V110 H160 V90 H260 V110 H360 V90 H400 V110 H480 V90 H600',
  ];
  const paths = rows.map((path, i) => `<path d="${path}" style="animation-delay:${i * 0.6}s"/>`).join('');
  return el('div', { class: 'hero-traces', html: `<svg viewBox="0 0 600 120" preserveAspectRatio="none">${paths}</svg>` });
}

export function createWelcome(onStart: () => void, onLearn: () => void): Modal {
  let modal: Modal | null = null;
  const finish = (action: () => void) => () => {
    modal?.close();
    action();
  };
  const content = [
    traceDecoration(),
    el('div', { class: 'hero-grid' }, [
      el('div', { class: 'hero-copy' }, [
        el('div', { class: 'hero-brand' }, [el('span', { class: 'logo-mark', html: LOGO_MARK }), el('span', { text: 'phdl' }), el('span', { class: 'hero-tag', text: 'Python-style HDL' })]),
        el('h1', { html: 'Hardware,<br><span class="gradient-text">written like Python.</span>' }),
        el('p', { class: 'hero-lead', text: 'Describe digital logic in a language you already know. phdl elaborates it to gates, draws the schematic, and simulates it right here in your browser.' }),
        el('div', { class: 'hero-actions' }, [
          el('button', { class: 'button primary large', on: { click: finish(onStart) } }, [el('span', { text: 'Open the editor' }), icon(ICONS.arrowRight)]),
          el('button', { class: 'button ghost large', on: { click: finish(onLearn) } }, [icon(ICONS.book), el('span', { text: 'Language guide' })]),
        ]),
      ]),
      el('div', { class: 'hero-code' }, [
        el('div', { class: 'hero-code-bar' }, [el('i'), el('i'), el('i'), el('span', { text: 'adder.phdl' })]),
        el('pre', { html: highlightToHtml(PREVIEW) }),
      ]),
    ]),
    el('div', { class: 'hero-features' }, FEATURES.map(([markup, title, text]) =>
      el('div', { class: 'hero-feature' }, [icon(markup, 'feature-icon'), el('div', { class: 'feature-title', text: title }), el('div', { class: 'feature-text', text })]),
    )),
  ];
  modal = createModal('welcome-card', content, onStart);
  return modal;
}
