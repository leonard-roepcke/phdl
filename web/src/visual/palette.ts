import { el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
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
  const button = el('button', { class: 'palette-button', title: 'Create your own block and place it here; double-click it to build what is inside' }, ['+ New block']);
  const root = el('div', { class: 'palette-new' }, [button, input]);
  const setNaming = (naming: boolean) => {
    root.classList.toggle('is-naming', naming);
    input.value = '';
    if (naming) input.focus();
  };
  button.addEventListener('click', () => setNaming(true));
  input.addEventListener('blur', () => setNaming(false));
  input.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') setNaming(false);
    if (event.key !== 'Enter' || input.value.trim() === '') return;
    const name = input.value;
    setNaming(false);
    onAdd({ kind: 'block', name });
  });
  return root;
}

export function createPalette(chips: PaletteChip[], onAdd: (item: PaletteItem) => void, onDelete: () => void): HTMLElement {
  const button = (label: string, title: string, item: PaletteItem, className = '') =>
    el('button', { class: `palette-button ${className}`, title, on: { click: () => onAdd(item) } }, [label]);
  const gates = Object.entries(GATE_CALLEES).map(([callee, gate]) => button(gate.label, `Add a ${gate.label} gate`, { kind: 'part', callee, args: gate.args }));
  return el('div', { class: 'visual-palette' }, [
    el('div', { class: 'palette-title', title: 'Add parts with these buttons, drag from an output dot to an input dot to connect them, click a block and press Delete to remove it. The code updates as you go; Ctrl+Z in the editor undoes.' }, [icon(ICONS.pencil), el('span', { text: 'Build' })]),
    button('+ Input', 'Add an input port', { kind: 'input' }, 'is-port'),
    button('+ Output', 'Add an output port', { kind: 'output' }, 'is-port'),
    el('div', { class: 'palette-divider' }),
    ...gates,
    el('div', { class: 'palette-divider' }),
    blockCreator(onAdd),
    chipPicker(chips, onAdd),
    el('div', { class: 'palette-divider' }),
    el('button', { class: 'palette-button palette-delete is-disabled', title: 'Delete the selected block (Delete key)', on: { click: onDelete } }, [icon(ICONS.trash)]),
  ]);
}
