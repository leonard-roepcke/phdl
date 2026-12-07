import { el } from '../util/dom';

export interface ResizerOptions {
  axis: 'x' | 'y';
  min: number;
  max: () => number;
  initial: number;
  invert?: boolean;
  onResize(size: number): void;
}

export function createResizer(options: ResizerOptions): HTMLElement {
  const handle = el('div', { class: `resizer resizer-${options.axis}`, attrs: { role: 'separator', 'aria-orientation': options.axis === 'x' ? 'vertical' : 'horizontal' } });
  let size = options.initial;
  let origin: { pointer: number; size: number } | null = null;
  const coordinate = (event: PointerEvent) => (options.axis === 'x' ? event.clientX : event.clientY);
  handle.addEventListener('pointerdown', (event) => {
    origin = { pointer: coordinate(event), size };
    handle.setPointerCapture(event.pointerId);
    document.body.classList.add(`is-resizing-${options.axis}`);
  });
  handle.addEventListener('pointermove', (event) => {
    if (!origin) return;
    const delta = (coordinate(event) - origin.pointer) * (options.invert ? -1 : 1);
    size = Math.round(Math.min(options.max(), Math.max(options.min, origin.size + delta)));
    options.onResize(size);
  });
  const finish = () => {
    origin = null;
    document.body.classList.remove(`is-resizing-${options.axis}`);
  };
  handle.addEventListener('pointerup', finish);
  handle.addEventListener('pointercancel', finish);
  handle.addEventListener('dblclick', () => {
    size = options.initial;
    options.onResize(size);
  });
  options.onResize(size);
  return handle;
}
