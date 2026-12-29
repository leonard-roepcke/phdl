import { el, icon } from '../util/dom';
import { ICONS } from './icons';
import { isPhysicalKey } from './keyboard-presence.ts';

export interface TouchKeys {
  root: HTMLElement;
  remove(): void;
}

interface KeyActions {
  submitLabel: string;
  onSubmit(): void;
  onCancel(): void;
}

const LETTER_ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm_'];
const NUMBER_ROWS = ['123', '456', '789'];

function typeInto(input: HTMLInputElement, text: string): void {
  const start = input.selectionStart ?? input.value.length;
  input.setRangeText(text, start, input.selectionEnd ?? start, 'end');
  input.dispatchEvent(new Event('input'));
}

function eraseFrom(input: HTMLInputElement): void {
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  input.setRangeText('', start === end ? Math.max(0, start - 1) : start, end, 'end');
  input.dispatchEvent(new Event('input'));
}

function key(label: string, action: () => void, className = '', content: Node | string = label): HTMLElement {
  return el('button', { class: `touch-key ${className}`, attrs: { type: 'button', tabindex: '-1', 'aria-label': label }, on: { click: action } }, [content]);
}

function keyRow(keys: HTMLElement[]): HTMLElement {
  return el('div', { class: 'touch-key-row' }, keys);
}

function mountKeys(input: HTMLInputElement, className: string, children: HTMLElement[]): TouchKeys {
  const root = el('div', { class: `touch-keys ${className}` }, children);
  const onKey = (event: KeyboardEvent) => {
    if (event.isTrusted && isPhysicalKey(event)) remove();
  };
  const remove = () => {
    root.remove();
    window.removeEventListener('keydown', onKey, true);
  };
  root.addEventListener('mousedown', (event) => event.preventDefault());
  window.addEventListener('keydown', onKey, true);
  input.inputMode = 'none';
  return { root, remove };
}

export function createNumberPad(input: HTMLInputElement, onSubmit: () => void): TouchKeys {
  const digit = (label: string) => key(label, () => typeInto(input, label));
  return mountKeys(input, 'number-pad', [
    ...NUMBER_ROWS.map((row) => keyRow([...row].map(digit))),
    keyRow([
      key('Delete digit', () => eraseFrom(input), 'is-quiet', '⌫'),
      digit('0'),
      key('Set value', onSubmit, 'is-primary', icon(ICONS.check)),
    ]),
  ]);
}

export function createLetterKeys(input: HTMLInputElement, actions: KeyActions): TouchKeys {
  const preview = el('div', { class: 'touch-preview', attrs: { 'aria-hidden': 'true' } });
  const keys: { element: HTMLElement; letter: string }[] = [];
  let upper = true;
  const caseOf = (letter: string) => (upper ? letter.toUpperCase() : letter);
  const shift = key('Shift', () => setUpper(!upper), 'is-quiet', '⇧');
  const setUpper = (next: boolean) => {
    upper = next;
    shift.classList.toggle('is-on', upper);
    keys.forEach(({ element, letter }) => { element.textContent = caseOf(letter); });
  };
  const letterKey = (letter: string) => {
    const element = key(letter, () => {
      typeInto(input, caseOf(letter));
      setUpper(false);
    });
    keys.push({ element, letter });
    return element;
  };
  const showName = () => {
    preview.textContent = input.value || input.placeholder;
    preview.classList.toggle('is-empty', input.value === '');
  };
  const rows = LETTER_ROWS.map((row) => [...row].map(letterKey));
  rows[3].unshift(shift);
  rows[3].push(key('Delete letter', () => eraseFrom(input), 'is-quiet', '⌫'));
  input.addEventListener('input', showName);
  showName();
  setUpper(true);
  return mountKeys(input, 'letter-keys', [
    preview,
    ...rows.map(keyRow),
    keyRow([key('Cancel', actions.onCancel, 'is-quiet is-wide'), key(actions.submitLabel, actions.onSubmit, 'is-primary is-wide')]),
  ]);
}
