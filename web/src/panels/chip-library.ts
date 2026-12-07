import type { ChipInfo, ChipPort } from '../engine/types';
import { clear, el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';

export interface LibraryCallbacks {
  onOpen(chipName: string): void;
  onJump(chipName: string): void;
}

function paramText(param: ChipInfo['params'][number]): string {
  if (typeof param === 'string') return param;
  return param.default === undefined || param.default === null ? param.name : `${param.name}=${param.default}`;
}

function portText(port: ChipPort): string {
  return port.width === 1 ? port.name : `${port.name}[${port.width}]`;
}

function signature(chip: ChipInfo): HTMLElement {
  const params = chip.params.length > 0 ? `[${chip.params.map(paramText).join(', ')}]` : '';
  const inputs = chip.inputs.map(portText).join(', ');
  const outputs = chip.outputs.map(portText).join(', ');
  const outText = chip.outputs.length === 1 ? outputs : `(${outputs})`;
  return el('div', { class: 'lib-sig' }, [
    el('span', { class: 'tk-punct', text: params ? params + '(' : '(' }),
    el('span', { class: 'tk-var', text: inputs }),
    el('span', { class: 'tk-punct', text: ')' }),
    el('span', { class: 'tk-arrow', text: ' → ' }),
    el('span', { class: 'tk-var', text: outText }),
  ]);
}

export class ChipLibrary {
  readonly root: HTMLElement;
  private readonly list: HTMLElement;
  private readonly filter: HTMLInputElement;
  private chips: ChipInfo[] = [];
  private top = '';
  private active = '';

  constructor(private readonly callbacks: LibraryCallbacks) {
    this.filter = el('input', { class: 'lib-filter', attrs: { placeholder: 'Filter chips…', spellcheck: 'false' }, on: { input: () => this.render() } });
    this.list = el('div', { class: 'lib-list' });
    this.root = el('div', { class: 'chip-library' }, [
      el('div', { class: 'lib-search' }, [icon(ICONS.search), this.filter]),
      this.list,
    ]);
    this.render();
  }

  setChips(chips: ChipInfo[], top: string): void {
    this.chips = chips;
    this.top = top;
    this.render();
  }

  setActive(chipName: string): void {
    if (chipName === this.active) return;
    this.active = chipName;
    this.list.querySelectorAll<HTMLElement>('.lib-item').forEach((item) => item.classList.toggle('is-active', item.dataset.chip === chipName));
  }

  private render(): void {
    clear(this.list);
    const query = this.filter.value.trim().toLowerCase();
    const visible = this.chips.filter((chip) => chip.name.toLowerCase().includes(query));
    if (visible.length === 0) {
      this.list.append(el('div', { class: 'side-empty' }, [
        el('div', { class: 'empty-title', text: this.chips.length === 0 ? 'No chips yet' : 'No match' }),
        el('div', { class: 'empty-detail', text: this.chips.length === 0 ? 'Declare a chip with “chip Name(a, b) -> out:”.' : 'Try a different filter.' }),
      ]));
      return;
    }
    visible.forEach((chip, i) => this.list.append(this.item(chip, i)));
  }

  private item(chip: ChipInfo, index: number): HTMLElement {
    const isTop = chip.name === this.top;
    const activate = (event: MouseEvent | KeyboardEvent) => (event.altKey ? this.callbacks.onJump : this.callbacks.onOpen)(chip.name);
    const codeButton = el('button', {
      class: 'lib-code',
      title: 'Jump to code (Alt+click)',
      on: { click: (event) => { event.stopPropagation(); this.callbacks.onJump(chip.name); } },
    }, [icon(ICONS.code)]);
    const item = el('div', {
      class: `lib-item${isTop ? ' is-top' : ''}${chip.name === this.active ? ' is-active' : ''}`,
      title: 'Show in schematic',
      attrs: { role: 'button', tabindex: '0', 'data-chip': chip.name },
      on: {
        click: activate,
        keydown: (event) => { if (event.key === 'Enter') activate(event); },
      },
    }, [
      el('div', { class: 'lib-head' }, [
        el('span', { class: 'lib-name', text: chip.name }),
        isTop ? el('span', { class: 'top-badge', text: 'top' }) : null,
        el('span', { class: 'lib-ports', text: `${chip.inputs.length} in · ${chip.outputs.length} out` }),
        codeButton,
      ]),
      signature(chip),
    ]);
    item.style.animationDelay = `${Math.min(index, 12) * 18}ms`;
    return item;
  }
}
