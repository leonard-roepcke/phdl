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
}

const STAT_FIELDS: [keyof CompileStats, string][] = [
  ['gates', 'gates'],
  ['regs', 'regs'],
  ['nets', 'nets'],
  ['depth', 'depth'],
  ['instances', 'instances'],
];

export function createStatusbar(): Statusbar {
  const cursor = el('span', { class: 'sb-item', text: 'Ln 1, Col 1' });
  const stats = el('div', { class: 'sb-stats' });
  const problems = el('span', { class: 'sb-item sb-problems' });
  const oscillation = el('span', { class: 'sb-item sb-osc' }, [icon(ICONS.warn), el('span', { text: 'oscillating' })]);
  const root = el('footer', { class: 'statusbar' }, [
    el('div', { class: 'sb-left' }, [problems, cursor]),
    stats,
    el('div', { class: 'sb-right' }, [oscillation]),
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
  };
}
