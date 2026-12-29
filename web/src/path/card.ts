import { el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import { LEVELS, type Level } from './levels';

export interface CardActions {
  onNext(): void;
  onMap(): void;
  onRestart(): void;
  onTry(row: number): void;
}

export interface CardState {
  level: Level;
  passed: boolean[];
  solved: string[];
  hasNext: boolean;
}

function progressBar(solved: string[]): HTMLElement {
  return el('div', { class: 'mn-steps__bar', attrs: { 'aria-hidden': 'true' } }, LEVELS.map((level) => el('i', { class: solved.includes(level.chip) ? 'is-done' : '' })));
}

function goalTable({ level, passed }: CardState, onTry: (row: number) => void): HTMLElement {
  const inputs = Object.keys(level.rows[0].set);
  const outputs = Object.keys(level.rows[0].expect);
  const cell = (tag: 'th' | 'td', text: string, first: boolean) => el(tag, { class: first ? 'is-output is-first' : '', text });
  const head = el('tr', {}, [
    ...(level.clocked ? [el('th', { text: 'tick' })] : []),
    ...inputs.map((name) => el('th', { text: name })),
    ...outputs.map((name, i) => cell('th', name, i === 0)),
    el('th', {}, [el('span', { class: 'path-hidden', text: 'correct' })]),
  ]);
  const body = level.rows.map((row, i) => {
    const line = el('tr', { class: passed[i] ? 'is-passed' : '', attrs: { 'data-row': String(i) } }, [
      ...(level.clocked ? [el('td', { class: 'path-tick', text: String(i + 1) })] : []),
      ...inputs.map((name) => el('td', { text: String(row.set[name]) })),
      ...outputs.map((name, column) => cell('td', String(row.expect[name]), column === 0)),
      el('td', { class: 'path-mark' }, [passed[i] ? icon(ICONS.check) : null, el('span', { class: 'path-hidden', text: passed[i] ? 'yes' : 'not yet' })]),
    ]);
    if (level.clocked) return line;
    line.title = 'Try this row';
    line.tabIndex = 0;
    line.addEventListener('click', () => onTry(i));
    line.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.stopPropagation();
      onTry(i);
    });
    return line;
  });
  return el('table', { class: 'path-table' }, [el('thead', {}, [head]), el('tbody', {}, body)]);
}

function hintBox(hints: string[]): HTMLElement | null {
  if (hints.length === 0) return null;
  const list = el('div', { class: 'path-hints', attrs: { 'aria-live': 'polite' } });
  let shown = 0;
  const more = el('button', { class: 'mn-btn mn-btn--ghost mn-btn--sm path-hint', text: 'Hint' });
  more.addEventListener('click', () => {
    list.append(el('p', { text: hints[shown] }));
    shown += 1;
    more.textContent = 'Another hint';
    more.hidden = shown >= hints.length;
  });
  return el('div', {}, [list, more]);
}

export function createCard(actions: CardActions) {
  const root = el('section', { class: 'path-card', attrs: { 'aria-label': 'Puzzle' } });
  const dock = el('div', { class: 'path-parts' });
  let shownChip = '';
  let hints: HTMLElement | null = null;
  return {
    root,
    dock,
    show(state: CardState): void {
      const { level, passed, solved, hasNext } = state;
      if (level.chip !== shownChip) hints = hintBox(level.hints);
      shownChip = level.chip;
      const done = passed.length > 0 && passed.every(Boolean);
      root.classList.toggle('is-solved', done);
      root.dataset.chip = level.chip;
      root.replaceChildren(
        el('button', { class: 'path-head', title: 'All puzzles', on: { click: actions.onMap } }, [progressBar(solved)]),
        el('div', { class: 'path-title' }, [
          el('h2', { text: level.title }),
          el('button', { class: 'icon-button sm', title: 'Start this puzzle over', attrs: { 'aria-label': 'Start this puzzle over' }, on: { click: actions.onRestart } }, [icon(ICONS.reset)]),
        ]),
        el('p', { class: 'path-goal', text: level.goal }),
        goalTable(state, actions.onTry),
        dock,
        ...(done ? [
          el('p', { class: 'path-reward', text: level.reward, attrs: { role: 'status' } }),
          el('button', { class: 'mn-btn mn-btn--sm mn-btn--block path-next', text: hasNext ? 'Next' : 'Build your own', on: { click: actions.onNext } }),
        ] : hints ? [hints] : []),
      );
    },
    markRow(values: Map<string, string | undefined>, level: Level): void {
      const matches = (row: Record<string, number>) => Object.entries(row).every(([name, value]) => BigInt(values.get(name) || '0x0') === BigInt(value));
      root.querySelectorAll<HTMLElement>('tr[data-row]').forEach((line, i) => line.classList.toggle('is-now', !level.clocked && matches(level.rows[i].set)));
    },
  };
}
