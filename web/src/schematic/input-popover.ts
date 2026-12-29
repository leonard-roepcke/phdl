import type { PortInfo } from '../engine/types';
import { el, icon } from '../util/dom';
import { formatDecimal, maskFor } from '../util/hex';
import { ICONS } from '../ui/icons';
import { createNumberPad } from '../ui/touch-keys';
import { touchKeysNeeded } from '../ui/keyboard-presence';
import { createBusEditor, type BusEditor } from '../panels/bus-editor';

export interface InputPopover {
  readonly port: PortInfo;
  readonly root: HTMLElement;
  update(value: bigint): void;
  place(anchor: DOMRect, container: DOMRect): void;
  focus(): void;
  remove(): void;
}

const GAP = 10;

export function createInputPopover(port: PortInfo, current: () => bigint, commit: (value: bigint) => void, close: () => void): InputPopover {
  const editor: BusEditor = createBusEditor(port, current, commit);
  const pad = touchKeysNeeded() ? createNumberPad(editor.field, () => editor.submit() && close()) : null;
  const root = el('div', { class: `input-popover${pad ? ' is-floating' : ''}`, attrs: { role: 'dialog', 'aria-label': `Set ${port.name}` } }, [
    el('header', { class: 'popover-head' }, [
      el('span', { class: 'popover-name', text: port.name }),
      el('span', { class: 'width-tag', text: `[${port.width}]` }),
      el('span', { class: 'popover-hint', text: 'top input' }),
      el('button', { class: 'icon-button popover-close', title: 'Close (Esc)', on: { click: close } }, [icon(ICONS.close)]),
    ]),
    el('div', { class: 'popover-fields' }, [el('span', { class: 'popover-range', text: `0 – ${formatDecimal(maskFor(port.width))}` }), editor.field]),
    editor.bits?.root ?? null,
    pad?.root,
  ]);
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
    event.stopPropagation();
  });
  root.addEventListener('pointerdown', (event) => event.stopPropagation());
  root.addEventListener('wheel', (event) => event.stopPropagation());
  return {
    port,
    root,
    update: editor.update,
    focus() {
      if (!pad) return;
      editor.field.focus({ preventScroll: true });
      editor.field.select();
    },
    remove() {
      pad?.remove();
      root.remove();
    },
    place(anchor, panel) {
      const container = pad ? new DOMRect(0, 0, window.innerWidth, window.innerHeight) : panel;
      const width = root.offsetWidth;
      const left = Math.min(Math.max(8, anchor.left - container.left), container.width - width - 8);
      const below = anchor.bottom - container.top + GAP;
      const fitsBelow = below + root.offsetHeight < container.height - 8;
      const top = fitsBelow ? below : anchor.top - container.top - GAP - root.offsetHeight;
      root.style.transform = `translate(${Math.round(left)}px, ${Math.round(Math.max(8, top))}px)`;
    },
  };
}
