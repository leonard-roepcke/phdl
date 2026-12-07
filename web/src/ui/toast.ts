import { el, icon } from '../util/dom';
import { ICONS } from './icons';

type Tone = 'info' | 'success' | 'warning';

const TONE_ICON: Record<Tone, string> = { info: ICONS.spark, success: ICONS.check, warning: ICONS.warn };

let host: HTMLElement | null = null;

function ensureHost(): HTMLElement {
  host ??= document.body.appendChild(el('div', { class: 'toast-host', attrs: { 'aria-live': 'polite' } }));
  return host;
}

export function toast(message: string, tone: Tone = 'info', detail?: string): void {
  const item = el('div', { class: `toast toast-${tone}` }, [
    icon(TONE_ICON[tone], 'toast-icon'),
    el('div', { class: 'toast-text' }, [el('div', { text: message }), detail ? el('div', { class: 'toast-detail', text: detail }) : null]),
  ]);
  ensureHost().append(item);
  setTimeout(() => item.classList.add('is-leaving'), 2600);
  setTimeout(() => item.remove(), 3000);
}
