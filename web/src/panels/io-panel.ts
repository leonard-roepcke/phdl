import type { CompileSuccess, PortInfo, SignalInfo } from '../engine/types';
import { clear, el } from '../util/dom';
import { bitAt, formatHex, parseHex, parseUserNumber, toggleBit } from '../util/hex';

const CLOCK_NAMES = new Set(['clk', 'clock']);
const MAX_BIT_CELLS = 32;

type Updater = (values: Record<string, string>) => void;

export interface IoCallbacks {
  onInput(name: string, hexValue: string, width: number): void;
}

function widthTag(width: number): HTMLElement | null {
  return width > 1 ? el('span', { class: 'width-tag', text: `[${width}]` }) : null;
}

function nameCell(port: PortInfo, extra?: HTMLElement): HTMLElement {
  return el('div', { class: 'io-name' }, [el('span', { class: 'io-label', text: port.name }), widthTag(port.width), extra ?? null]);
}

function bitCells(width: number, className: string, onToggle?: (index: number) => void): { root: HTMLElement; cells: HTMLElement[] } {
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

function decimalOf(value: bigint): string {
  return value.toString(10);
}

export class IoPanel {
  readonly root: HTMLElement;
  private updaters: Updater[] = [];
  private current: Record<string, string> = {};

  constructor(private readonly callbacks: IoCallbacks) {
    this.root = el('div', { class: 'io-panel' });
    this.renderEmpty();
  }

  setDesign(design: CompileSuccess): void {
    clear(this.root);
    this.updaters = [];
    const inputs = design.inputs.filter((port) => !CLOCK_NAMES.has(port.name));
    const clockName = design.clock ?? design.inputs.find((port) => CLOCK_NAMES.has(port.name))?.name;
    const clocks = clockName ? [{ name: clockName, width: 1 }] : [];
    const internal = design.signals.filter((signal) => signal.kind !== 'input' && signal.kind !== 'output' && signal.name !== clockName);
    this.root.append(
      this.section('Inputs', inputs.length, [...clocks.map((port) => this.clockRow(port)), ...inputs.map((port) => this.inputRow(port))], 'No user inputs — this design is driven by the clock alone.'),
      this.section('Outputs', design.outputs.length, design.outputs.map((port) => this.outputRow(port)), 'This chip has no outputs.'),
      this.section('Signals', internal.length, internal.map((signal) => this.signalRow(signal)), 'No named internal signals.'),
    );
    this.update(this.current);
  }

  update(values: Record<string, string>): void {
    this.current = values;
    this.updaters.forEach((update) => update(values));
  }

  private renderEmpty(): void {
    this.root.append(el('div', { class: 'side-empty' }, [
      el('div', { class: 'empty-title', text: 'No design yet' }),
      el('div', { class: 'empty-detail', text: 'Inputs and outputs of the top chip appear here after a successful compile.' }),
    ]));
  }

  private section(title: string, count: number, rows: HTMLElement[], emptyText: string): HTMLElement {
    const body = rows.length > 0 ? rows : [el('div', { class: 'io-none', text: emptyText })];
    return el('section', { class: 'io-section' }, [
      el('header', { class: 'io-section-head' }, [el('span', { text: title }), el('span', { class: 'count', text: String(count) })]),
      el('div', { class: 'io-rows' }, body),
    ]);
  }

  private clockRow(port: PortInfo): HTMLElement {
    return el('div', { class: 'io-row io-clock' }, [
      nameCell(port),
      el('span', { class: 'clock-badge', text: 'auto clock' }),
    ]);
  }

  private commit(port: PortInfo, value: bigint): void {
    const hex = formatHex(value, port.width);
    this.current = { ...this.current, [port.name]: hex };
    this.update(this.current);
    this.callbacks.onInput(port.name, hex, port.width);
  }

  private inputRow(port: PortInfo): HTMLElement {
    return port.width === 1 ? this.switchRow(port) : this.busInputRow(port);
  }

  private switchRow(port: PortInfo): HTMLElement {
    const toggle = el('button', {
      class: 'switch',
      attrs: { role: 'switch', 'aria-checked': 'false', 'aria-label': port.name },
      on: { click: () => this.commit(port, parseHex(this.current[port.name]) ^ 1n) },
    }, [el('span', { class: 'switch-knob' })]);
    const valueLabel = el('span', { class: 'io-bit-value', text: '0' });
    this.updaters.push((values) => {
      const high = parseHex(values[port.name]) === 1n;
      toggle.classList.toggle('is-on', high);
      toggle.setAttribute('aria-checked', String(high));
      valueLabel.textContent = high ? '1' : '0';
    });
    return el('div', { class: 'io-row' }, [nameCell(port), el('div', { class: 'io-control' }, [valueLabel, toggle])]);
  }

  private busInputRow(port: PortInfo): HTMLElement {
    const field = el('input', { class: 'hex-field', attrs: { spellcheck: 'false', 'aria-label': `${port.name} value` } });
    const decimal = el('span', { class: 'io-dec' });
    const submit = () => {
      const parsed = parseUserNumber(field.value, port.width);
      field.classList.toggle('is-invalid', parsed === null);
      if (parsed !== null) this.commit(port, parsed);
    };
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') submit();
      if (event.key === 'Escape') field.blur();
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        this.commit(port, parseHex(this.current[port.name]) + (event.key === 'ArrowUp' ? 1n : -1n + (1n << BigInt(port.width))));
      }
    });
    field.addEventListener('blur', submit);
    const bits = port.width <= MAX_BIT_CELLS
      ? bitCells(port.width, 'bit-cell', (index) => this.commit(port, toggleBit(parseHex(this.current[port.name]), index)))
      : null;
    this.updaters.push((values) => {
      const value = parseHex(values[port.name]);
      if (document.activeElement !== field) field.value = formatHex(value, port.width);
      decimal.textContent = decimalOf(value);
      bits?.cells.forEach((cell, index) => cell.classList.toggle('is-on', bitAt(value, index)));
    });
    return el('div', { class: 'io-row io-bus' }, [
      el('div', { class: 'io-bus-head' }, [nameCell(port), el('div', { class: 'io-control' }, [decimal, field])]),
      bits?.root ?? null,
    ]);
  }

  private outputRow(port: PortInfo): HTMLElement {
    if (port.width === 1) {
      const led = el('span', { class: 'led' });
      const valueLabel = el('span', { class: 'io-bit-value' });
      this.updaters.push((values) => {
        const high = parseHex(values[port.name]) === 1n;
        led.classList.toggle('is-on', high);
        valueLabel.textContent = high ? '1' : '0';
      });
      return el('div', { class: 'io-row' }, [nameCell(port), el('div', { class: 'io-control' }, [valueLabel, led])]);
    }
    const hex = el('span', { class: 'io-hex' });
    const decimal = el('span', { class: 'io-dec' });
    const bits = port.width <= MAX_BIT_CELLS ? bitCells(port.width, 'bit-led') : null;
    this.updaters.push((values) => {
      const value = parseHex(values[port.name]);
      hex.textContent = formatHex(value, port.width);
      decimal.textContent = decimalOf(value);
      bits?.cells.forEach((cell, index) => cell.classList.toggle('is-on', bitAt(value, index)));
    });
    return el('div', { class: 'io-row io-bus' }, [
      el('div', { class: 'io-bus-head' }, [nameCell(port), el('div', { class: 'io-control' }, [decimal, hex])]),
      bits?.root ?? null,
    ]);
  }

  private signalRow(signal: SignalInfo): HTMLElement {
    const value = el('span', { class: 'sig-value' });
    this.updaters.push((values) => {
      const next = formatHex(parseHex(values[signal.name]), signal.width);
      if (value.textContent !== next) value.textContent = next;
      value.classList.toggle('is-high', signal.width === 1 && next !== '0x0');
    });
    return el('div', { class: 'io-row sig-row' }, [
      nameCell(signal, el('span', { class: `kind-tag kind-${signal.kind}`, text: signal.kind })),
      value,
    ]);
  }
}
