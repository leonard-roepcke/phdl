import { el, icon } from '../util/dom';
import { ICONS } from './icons';

export interface Modal {
  root: HTMLElement;
  open(): void;
  close(): void;
  readonly isOpen: boolean;
}

export function createModal(className: string, content: HTMLElement[], onClose?: () => void): Modal {
  const card = el('div', { class: `modal-card ${className}`, attrs: { role: 'dialog', 'aria-modal': 'true' } }, content);
  const root = el('div', { class: 'modal-backdrop' }, [card]);
  const modal: Modal = {
    root,
    open: () => root.classList.add('is-open'),
    close: () => {
      if (!root.classList.contains('is-open')) return;
      root.classList.remove('is-open');
      onClose?.();
    },
    get isOpen() {
      return root.classList.contains('is-open');
    },
  };
  root.addEventListener('pointerdown', (event) => {
    if (event.target === root) modal.close();
  });
  return modal;
}

export function closeButton(action: () => void): HTMLElement {
  return el('button', { class: 'icon-button modal-close', title: 'Close (Esc)', on: { click: action } }, [icon(ICONS.close)]);
}

const SHORTCUTS: [string[], string][] = [
  [['Ctrl', 'Enter'], 'Compile now'],
  [['Ctrl', 'S'], 'Save project'],
  [['Ctrl', 'O'], 'Open a project'],
  [['Alt', 'N'], 'New project'],
  [['Alt', 'L'], 'Switch language (phdl, HDL, VHDL)'],
  [['F2'], 'Rename project'],
  [['Space'], 'Step one cycle'],
  [['Shift', 'Space'], 'Step 10 cycles'],
  [['R'], 'Run / pause'],
  [['Shift', 'R'], 'Reset simulation'],
  [['F'], 'Fit schematic'],
  [['Backspace'], 'Up one hierarchy level'],
  [['Alt', '1'], 'Show / hide code'],
  [['Alt', '2'], 'Show / hide schematic'],
  [['Alt', '3'], 'Show / hide waveform'],
  [['L'], 'Language reference'],
  [['?'], 'This help'],
  [['Esc'], 'Close overlays / leave editor'],
];

export function helpContent(onClose: () => void): HTMLElement[] {
  const rows = SHORTCUTS.map(([keys, label]) =>
    el('div', { class: 'shortcut-row' }, [
      el('span', { text: label }),
      el('span', { class: 'keys' }, keys.map((key) => el('kbd', { text: key }))),
    ]),
  );
  return [
    el('header', { class: 'modal-head' }, [
      el('div', { class: 'modal-title' }, [icon(ICONS.keyboard), el('span', { text: 'Keyboard shortcuts' })]),
      closeButton(onClose),
    ]),
    el('div', { class: 'shortcut-grid' }, rows),
    el('p', { class: 'modal-foot', text: 'Simulation shortcuts work whenever the editor is not focused. Press Esc to leave the editor.' }),
  ];
}
