import { el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import { createNameField } from '../ui/name-field';
import { GATE_CALLEES } from './edit';

export type PaletteItem = { kind: 'input'; width: number } | { kind: 'output'; width: number } | { kind: 'part'; callee: string; args: number } | { kind: 'block'; name: string };

const WIDTHS = [...Array.from({ length: 16 }, (_, i) => i + 1), 24, 32, 64];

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
  const button = el('button', { class: 'palette-button', title: 'Create your own block and place it here; select it and press Open to build what is inside' }, ['+ New block']);
  const field = createNameField({
    placeholder: 'Block name',
    submitLabel: 'Create block',
    onSubmit: (name) => onAdd({ kind: 'block', name }),
    onNaming: (naming) => root.classList.toggle('is-naming', naming),
  });
  const root = el('div', { class: 'palette-new' }, [button, field.input]);
  button.addEventListener('click', () => field.start());
  return root;
}

function widthLabel(width: number): string {
  return width === 1 ? '1 bit' : `${width} bits`;
}

export function showWidth(select: HTMLSelectElement, width: number): void {
  const widths = [...new Set([...WIDTHS, width])].sort((left, right) => left - right);
  select.replaceChildren(...widths.map((option) => el('option', { text: widthLabel(option), attrs: { value: String(option) } })));
  select.value = String(width);
}

function widthPicker(onWidth: (width: number) => void): HTMLSelectElement {
  const select = el('select', { class: 'palette-chips palette-width', title: 'Bits of the next input or output, or of the selected one', attrs: { 'aria-label': 'Port width in bits' } });
  select.addEventListener('change', () => onWidth(Number(select.value)));
  showWidth(select, 1);
  return select;
}

export interface PaletteParts {
  gates: string[] | null;
  chips: string[] | null;
  widths: boolean;
}

export const ALL_PARTS: PaletteParts = { gates: null, chips: null, widths: true };

export interface PaletteActions {
  onAdd(item: PaletteItem): void;
  onWidth(width: number): void;
  onOpen(): void;
  onUndo(): void;
  onDelete(): void;
}

export function createPalette(chips: PaletteChip[], parts: PaletteParts, { onAdd, onWidth, onOpen, onUndo, onDelete }: PaletteActions): HTMLElement {
  const button = (label: string, title: string, item: PaletteItem) =>
    el('button', { class: 'palette-button', title, on: { click: () => onAdd(item) } }, [label]);
  const width = widthPicker(onWidth);
  const portButton = (kind: 'input' | 'output', label: string) =>
    el('button', { class: 'palette-button is-port', title: `Add an ${kind} with the chosen number of bits`, on: { click: () => onAdd({ kind, width: Number(width.value) }) } }, [label]);
  const gates = Object.entries(GATE_CALLEES).filter(([callee]) => parts.gates?.includes(callee) ?? true).map(([callee, gate]) => button(gate.label, `Add a ${gate.label} gate`, { kind: 'part', callee, args: gate.args }));
  const fixedChips = (names: string[]) => names.flatMap((name) => {
    const chip = chips.find((candidate) => candidate.name === name);
    return chip ? [button(name, `Add ${name}`, { kind: 'part', callee: name, args: chip.inputs })] : [];
  });
  return el('div', { class: 'visual-palette' }, [
    el('div', { class: 'palette-parts' }, [
      el('div', { class: 'palette-title', title: 'Add parts with these buttons, drag from an output dot to an input dot to connect them, select a block to open or delete it. The code updates as you go.' }, [icon(ICONS.pencil), el('span', { text: 'Build' })]),
      ...(parts.chips ? [...gates, ...fixedChips(parts.chips)] : [
        portButton('input', '+ Input'),
        portButton('output', '+ Output'),
        parts.widths ? width : null,
        el('div', { class: 'palette-divider' }),
        ...gates,
        el('div', { class: 'palette-divider' }),
        blockCreator(onAdd),
        chipPicker(chips, onAdd),
      ]),
    ]),
    el('div', { class: 'palette-actions' }, [
      el('button', { class: 'palette-button palette-open is-disabled', title: 'Open the selected block (double-click)', on: { click: onOpen } }, ['Open']),
      el('button', { class: 'palette-button palette-undo', title: 'Undo the last change (Ctrl+Z in the editor)', attrs: { 'aria-label': 'Undo' }, on: { click: onUndo } }, [icon(ICONS.undo)]),
      el('button', { class: 'palette-button palette-delete is-disabled', title: 'Delete the selected block (Delete key)', on: { click: onDelete } }, [icon(ICONS.trash)]),
    ]),
  ]);
}
