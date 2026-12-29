import type { PortInfo } from '../engine/types';
import { el } from '../util/dom';
import { bitAt, parseUserNumber, toggleBit } from '../util/hex';

export const MAX_BIT_CELLS = 32;

export interface BitCells {
  root: HTMLElement;
  cells: HTMLElement[];
}

export interface BusEditor {
  field: HTMLInputElement;
  bits: BitCells | null;
  submit(): boolean;
  update(value: bigint): void;
}

export function bitCells(width: number, className: string, onToggle?: (index: number) => void): BitCells {
  const cells: HTMLElement[] = [];
  const groups: HTMLElement[] = [];
  for (let start = Math.ceil(width / 4) * 4 - 4; start >= 0; start -= 4) {
    const group = el('div', { class: 'bit-group' });
    for (let index = Math.min(width - 1, start + 3); index >= start; index--) {
      const cell = onToggle
        ? el('button', { class: className, title: `bit ${index}`, on: { click: () => onToggle(index) } })
        : el('span', { class: className, title: `bit ${index}` });
      cells[index] = cell;
      group.append(cell);
    }
    groups.push(group);
  }
  return { root: el('div', { class: 'bit-row' }, groups), cells };
}

export function createBusEditor(port: PortInfo, current: () => bigint, commit: (value: bigint) => void): BusEditor {
  const field = el('input', { class: 'number-field', attrs: { spellcheck: 'false', 'aria-label': `${port.name} value` } });
  const wrap = (1n << BigInt(port.width)) - 1n;
  const submit = () => {
    const parsed = parseUserNumber(field.value, port.width);
    field.classList.toggle('is-invalid', parsed === null);
    if (parsed === null) return false;
    field.value = parsed.toString();
    if (parsed !== current()) commit(parsed);
    return true;
  };
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') submit();
    if (event.key === 'Escape') field.blur();
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      commit((current() + (event.key === 'ArrowUp' ? 1n : wrap)) & wrap);
    }
  });
  field.addEventListener('blur', submit);
  const bits = port.width <= MAX_BIT_CELLS ? bitCells(port.width, 'bit-cell', (index) => commit(toggleBit(current(), index))) : null;
  return {
    field,
    bits,
    submit,
    update(value) {
      if (document.activeElement !== field) field.value = value.toString();
      bits?.cells.forEach((cell, index) => cell.classList.toggle('is-on', bitAt(value, index)));
    },
  };
}
