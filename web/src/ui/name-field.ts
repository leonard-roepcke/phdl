import { el } from '../util/dom';
import { touchKeysNeeded } from './keyboard-presence';
import { createLetterKeys, type TouchKeys } from './touch-keys';

export interface NameFieldOptions {
  placeholder: string;
  submitLabel: string;
  onSubmit(name: string): void;
  onNaming(naming: boolean): void;
}

export interface NameField {
  input: HTMLInputElement;
  start(): void;
}

export function createNameField({ placeholder, submitLabel, onSubmit, onNaming }: NameFieldOptions): NameField {
  const input = el('input', { class: 'name-field', attrs: { type: 'text', placeholder, 'aria-label': placeholder, spellcheck: 'false', autocomplete: 'off' } });
  let naming = false;
  let keys: TouchKeys | null = null;
  const stop = () => {
    if (!naming) return;
    naming = false;
    keys?.remove();
    keys = null;
    input.value = '';
    onNaming(false);
  };
  const submit = () => {
    const name = input.value.trim();
    if (name === '') return;
    stop();
    onSubmit(name);
  };
  input.addEventListener('blur', stop);
  input.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') stop();
    if (event.key === 'Enter') submit();
  });
  return {
    input,
    start() {
      naming = true;
      input.inputMode = 'text';
      keys = touchKeysNeeded() ? createLetterKeys(input, { submitLabel, onSubmit: submit, onCancel: stop }) : null;
      if (keys) document.body.append(keys.root);
      onNaming(true);
      input.focus();
    },
  };
}
