import { el, icon } from '../util/dom';
import { ICONS } from './icons';
import { createModal } from './modal';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
}

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    let answered = false;
    const finish = (answer: boolean) => {
      if (answered) return;
      answered = true;
      modal.close();
      setTimeout(() => modal.root.remove(), 300);
      resolve(answer);
    };
    const confirmButton = el('button', { class: `button ${options.danger ? 'danger' : 'primary'}`, text: options.confirmLabel, on: { click: () => finish(true) } });
    const content = [
      el('div', { class: 'confirm-body' }, [
        el('div', { class: `confirm-icon${options.danger ? ' is-danger' : ''}` }, [icon(options.danger ? ICONS.trash : ICONS.warn)]),
        el('div', {}, [el('div', { class: 'confirm-title', text: options.title }), el('p', { class: 'confirm-text', text: options.message })]),
      ]),
      el('div', { class: 'confirm-actions' }, [
        el('button', { class: 'button ghost bordered', text: 'Cancel', on: { click: () => finish(false) } }),
        confirmButton,
      ]),
    ];
    const modal = createModal('confirm-card', content, () => finish(false));
    modal.root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') finish(false);
      event.stopPropagation();
    });
    document.body.append(modal.root);
    requestAnimationFrame(() => {
      modal.open();
      confirmButton.focus();
    });
  });
}
