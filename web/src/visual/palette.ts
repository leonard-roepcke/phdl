import { el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import { createLetterKeys, type TouchKeys } from '../ui/touch-keys';
import { touchKeysNeeded } from '../ui/keyboard-presence';
import { GATE_CALLEES } from './edit';

export type PaletteItem = { kind: 'input' } | { kind: 'output' } | { kind: 'part'; callee: string; args: number } | { kind: 'block'; name: string };

export interface PaletteChip {
  name: string;
  inputs: number;
}

function chipPicker(chips: PaletteChip[], onAdd: (item: PaletteItem) => void): HTMLElement {
  const select = el('select', { class: 'palette-chips', attrs: { 'aria-label': 'Add a chip' } }, [
    el('option', { text: '+ Chip…', attrs: { value: '' } }),
    ...chips.map((chip) => el('option', { text: chip.name, attrs: { value: chip.name } })),
  ]);
  select.addEventListener('change', () => {
    const chip = chips.find((candidate) => candidate.name === select.value);
    select.value = '';
    if (chip) onAdd({ kind: 'part', callee: chip.name, args: chip.inputs });
  });
  return select;
}

function blockCreator(onAdd: (item: PaletteItem) => void): HTMLElement {
  const input = el('input', { class: 'palette-name', attrs: { type: 'text', placeholder: 'Block name', 'aria-label': 'Name of the new block', spellcheck: 'false', autocomplete: 'off' } });
  const button = el('button', { class: 'palette-button', title: 'Create your own block and place it here; select it and press Open to build what is inside' }, ['+ New block']);
  const root = el('div', { class: 'palette-new' }, [button, input]);
  let keys: TouchKeys | null = null;
  const submit = () => {
    if (input.value.trim() === '') return;
    const name = input.value;
    setNaming(false);
    onAdd({ kind: 'block', name });
  };
  const showKeys = (naming: boolean) => {
    keys?.remove();
    input.inputMode = 'text';
    keys = naming && touchKeysNeeded() ? createLetterKeys(input, { onSubmit: submit, onCancel: () => setNaming(false) }) : null;
    if (keys) document.body.append(keys.root);
  };
  const setNaming = (naming: boolean) => {
    root.classList.toggle('is-naming', naming);
    input.value = '';
    showKeys(naming);
    if (naming) input.focus();
  };
  button.addEventListener('click', () => setNaming(true));
  input.addEventListener('blur', () => setNaming(false));
  input.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') setNaming(false);
    if (event.key === 'Enter') submit();
  });
  return root;
}

export interface PaletteActions {
  onAdd(item: PaletteItem): void;
  onOpen(): void;
  onUndo(): void;
  onDelete(): void;
}

export function createPalette(chips: PaletteChip[], { onAdd, onOpen, onUndo, onDelete }: PaletteActions): HTMLElement {
  const button = (label: string, title: string, item: PaletteItem, className = '') =>
    el('button', { class: `palette-button ${className}`, title, on: { click: () => onAdd(item) } }, [label]);
  const gates = Object.entries(GATE_CALLEES).map(([callee, gate]) => button(gate.label, `Add a ${gate.label} gate`, { kind: 'part', callee, args: gate.args }));
  return el('div', { class: 'visual-palette' }, [
    el('div', { class: 'palette-parts' }, [
      el('div', { class: 'palette-title', title: 'Add parts with these buttons, drag from an output dot to an input dot to connect them, select a block to open or delete it. The code updates as you go.' }, [icon(ICONS.pencil), el('span', { text: 'Build' })]),
      button('+ Input', 'Add an input port', { kind: 'input' }, 'is-port'),
      button('+ Output', 'Add an output port', { kind: 'output' }, 'is-port'),
      el('div', { class: 'palette-divider' }),
      ...gates,
      el('div', { class: 'palette-divider' }),
      blockCreator(onAdd),
      chipPicker(chips, onAdd),
    ]),
    el('div', { class: 'palette-actions' }, [
      el('button', { class: 'palette-button palette-open is-disabled', title: 'Open the selected block (double-click)', on: { click: onOpen } }, ['Open']),
      el('button', { class: 'palette-button palette-undo', title: 'Undo the last change (Ctrl+Z in the editor)', attrs: { 'aria-label': 'Undo' }, on: { click: onUndo } }, [icon(ICONS.undo)]),
      el('button', { class: 'palette-button palette-delete is-disabled', title: 'Delete the selected block (Delete key)', on: { click: onDelete } }, [icon(ICONS.trash)]),
    ]),
  ]);
}
