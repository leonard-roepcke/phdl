import type { CompileStats } from '../engine/types';
import { el, icon } from '../util/dom';
import { ICONS } from './icons';
import { formatCount } from './speed';

export interface Statusbar {
  root: HTMLElement;
  setCursor(line: number, col: number): void;
  setStats(stats: CompileStats | null): void;
  setProblems(errors: number, warnings: number): void;
  setOscillating(oscillating: boolean): void;
  setBenchBusy(busy: boolean): void;
  setVim(enabled: boolean): void;
  setVisual(enabled: boolean): void;
}

const STAT_FIELDS: [keyof CompileStats, string][] = [
  ['gates', 'gates'],
  ['regs', 'regs'],
  ['nets', 'nets'],
  ['depth', 'depth'],
  ['instances', 'instances'],
];

export interface StatusbarCallbacks {
  onBench(): void;
  onToggleVim(): void;
  onToggleVisual(): void;
}

export function createStatusbar(callbacks: StatusbarCallbacks): Statusbar {
  const cursor = el('span', { class: 'sb-item', text: 'Ln 1, Col 1' });
  const stats = el('div', { class: 'sb-stats' });
  const problems = el('span', { class: 'sb-item sb-problems' });
  const oscillation = el('span', { class: 'sb-item sb-osc' }, [icon(ICONS.warn), el('span', { text: 'oscillating' })]);
  const benchButton = el('button', { class: 'sb-button', title: 'Measure raw simulation speed', on: { click: callbacks.onBench } }, [icon(ICONS.bolt), el('span', { text: 'Benchmark' })]);
  const vimButton = el('button', { class: 'sb-button sb-toggle', title: 'Vim keys: Esc normal, i insert, v visual · :w save · H/L switch design/test · Ctrl+H/J/K/L move between panes', on: { click: callbacks.onToggleVim } }, [el('span', { text: 'Vim' })]);
  const visualButton = el('button', { class: 'sb-button sb-toggle', title: 'Visual editing: add inputs, outputs, gates and chips in the schematic and wire them up; the code updates as you go', on: { click: callbacks.onToggleVisual } }, [el('span', { text: 'Visual' })]);
  const root = el('footer', { class: 'statusbar' }, [
    el('div', { class: 'sb-left' }, [problems, cursor]),
    stats,
    el('div', { class: 'sb-right' }, [oscillation, visualButton, vimButton, benchButton]),
  ]);
  return {
    root,
    setCursor: (line, col) => { cursor.textContent = `Ln ${line}, Col ${col}`; },
    setStats(value) {
      stats.replaceChildren(...(value ? STAT_FIELDS.map(([key, label]) =>
        el('span', { class: 'sb-stat' }, [el('b', { text: formatCount(value[key]) }), el('span', { text: label })]),
      ) : []));
    },
    setProblems(errors, warnings) {
      problems.className = `sb-item sb-problems${errors > 0 ? ' has-errors' : warnings > 0 ? ' has-warnings' : ''}`;
      problems.replaceChildren(
        el('span', { class: 'sb-error-count', text: `● ${errors}` }),
        el('span', { class: 'sb-warn-count', text: `▲ ${warnings}` }),
      );
    },
    setOscillating: (value) => oscillation.classList.toggle('is-visible', value),
    setBenchBusy: (busy) => benchButton.classList.toggle('is-busy', busy),
    setVim: (enabled) => vimButton.classList.toggle('is-on', enabled),
    setVisual: (enabled) => visualButton.classList.toggle('is-on', enabled),
  };
}
