import { el, icon } from '../util/dom';
import { ICONS } from './icons';
import { closeButton, createModal, type Modal } from './modal';
import { showNeeded } from './needs';
import type { Experience, Feature } from '../app/experience';
import type { WireValues } from '../schematic/wire-values';

export interface SettingsState {
  experience: Experience;
  largeTerminals: boolean;
  visual: boolean;
  vim: boolean;
  statusbar: boolean;
  wireValues: WireValues;
}

export interface SettingsActions {
  setExperience(level: Experience): void;
  setLargeTerminals(enabled: boolean): void;
  setVisual(enabled: boolean): void;
  setVim(enabled: boolean): void;
  setStatusbar(visible: boolean): void;
  setWireValues(values: { mode?: string; limit?: number }): void;
  resetPositions(): void;
  benchmark(): void;
  shortcuts(): void;
}

export interface Settings {
  modal: Modal;
  update(state: SettingsState): void;
}

const GITHUB_URL = 'https://github.com/leonard-roepcke/phdl';
const LEVELS: [Experience, string][] = [['beginner', 'Beginner'], ['normal', 'Normal'], ['pro', 'Pro']];
const WIRE_MODES: [string, string][] = [['auto', 'Auto'], ['on', 'Always'], ['off', 'Never']];

function row(title: string, description: string, control: HTMLElement, needs?: Feature): HTMLElement {
  return el('div', { class: 'mn-setting', attrs: needs ? { 'data-needs': needs } : {} }, [
    el('div', { class: 'mn-setting__text' }, [el('div', { class: 'mn-setting__title', text: title }), description ? el('div', { class: 'mn-setting__desc', text: description }) : null]),
    control,
  ]);
}

function toggle(label: string, id: string, change: (enabled: boolean) => void): HTMLInputElement {
  const input = el('input', { class: 'mn-switch', attrs: { type: 'checkbox', role: 'switch', 'aria-label': label, 'data-setting': id } });
  input.addEventListener('change', () => change(input.checked));
  return input;
}

function segmented<T extends string>(label: string, name: string, options: [T, string][], change: (value: T) => void): HTMLElement {
  return el('div', { class: 'mn-segmented', attrs: { role: 'radiogroup', 'aria-label': label } }, options.map(([value, text]) => {
    const input = el('input', { attrs: { type: 'radio', name, value } });
    input.addEventListener('change', () => change(value));
    return el('label', {}, [input, el('span', { text })]);
  }));
}

function check(root: HTMLElement, name: string, value: string): void {
  const input = root.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`);
  if (input) input.checked = true;
}

export function createSettings(actions: SettingsActions): Settings {
  const large = toggle('Large inputs and outputs', 'large-terminals', actions.setLargeTerminals);
  const visual = toggle('Visual editing', 'visual', actions.setVisual);
  const vim = toggle('Vim keys', 'vim', actions.setVim);
  const statusbar = toggle('Gate count bar', 'statusbar', actions.setStatusbar);
  const limit = el('input', { class: 'mn-input settings-limit', attrs: { type: 'number', min: '0', step: '10', 'aria-label': 'Hide wire values above this many wires' } });
  limit.addEventListener('change', () => actions.setWireValues({ limit: limit.value === '' ? Number.NaN : Number(limit.value) }));
  const limitRow = row('Hide above', 'Number of wires in a chip', limit, 'wireValues');
  const theme = el('label', { class: 'mn-theme-toggle', title: 'Light / dark', html: '<input type="checkbox" data-mn-theme-toggle aria-label="Dark mode"><span class="mn-theme-toggle__track"></span>' });
  const button = (text: string, run: () => void) => el('button', { class: 'mn-btn mn-btn--secondary mn-btn--sm', text, on: { click: run } });
  const leaving = (run: () => void) => () => {
    modal.close();
    run();
  };
  const body = el('div', { class: 'settings-body' }, [
    row('Your level', 'Decides which tools you see', segmented('Your level', 'experience', LEVELS, actions.setExperience)),
    row('Dark mode', '', theme),
    row('Large inputs and outputs', '', large),
    row('Visual editing', 'Build by dragging wires', visual, 'visualToggle'),
    row('Show wire values', 'Colors, dots and numbers. Slows down large chips', segmented('Show wire values', 'wire-values', WIRE_MODES, (mode) => actions.setWireValues({ mode })), 'wireValues'),
    limitRow,
    row('Gate count bar', 'Gates, registers and depth', statusbar, 'statusbar'),
    row('Vim keys', 'In the code editor', vim, 'vim'),
    row('Block positions', 'Undo all moved blocks of this chip', button('Reset', leaving(actions.resetPositions))),
    row('Benchmark', 'Measure raw simulation speed', button('Run', leaving(actions.benchmark)), 'benchmark'),
  ]);
  const modal = createModal('settings-card', [
    el('header', { class: 'modal-head' }, [
      el('div', { class: 'modal-title' }, [icon(ICONS.sliders), el('span', { text: 'Settings' })]),
      closeButton(() => modal.close()),
    ]),
    body,
    el('p', { class: 'modal-foot settings-foot' }, [
      el('button', { class: 'settings-link', text: 'Keyboard shortcuts', on: { click: leaving(actions.shortcuts) } }),
      el('a', { class: 'settings-link', text: 'phdl on GitHub', attrs: { href: GITHUB_URL, target: '_blank', rel: 'noopener' } }),
    ]),
  ]);
  return {
    modal,
    update(state) {
      check(body, 'experience', state.experience);
      check(body, 'wire-values', state.wireValues.mode);
      large.checked = state.largeTerminals;
      visual.checked = state.visual;
      vim.checked = state.vim;
      statusbar.checked = state.statusbar;
      limit.value = String(state.wireValues.limit);
      showNeeded(body, state.experience);
      limitRow.hidden ||= state.wireValues.mode !== 'auto';
    },
  };
}
