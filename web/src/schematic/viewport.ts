export interface Transform {
  scale: number;
  tx: number;
  ty: number;
}

const MIN_SCALE = 0.15;
const MAX_SCALE = 3;
const TAP_SLOP = 4;

export function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

export function zoomAround(current: Transform, factor: number, anchorX: number, anchorY: number): Transform {
  const scale = clampScale(current.scale * factor);
  const ratio = scale / current.scale;
  return { scale, tx: anchorX - (anchorX - current.tx) * ratio, ty: anchorY - (anchorY - current.ty) * ratio };
}

export function fitTransform(contentWidth: number, contentHeight: number, boxWidth: number, boxHeight: number): Transform {
  const padding = 24;
  const scale = clampScale(Math.min(1.5, (boxWidth - padding) / contentWidth, (boxHeight - padding - 60) / contentHeight));
  return { scale, tx: (boxWidth - contentWidth * scale) / 2, ty: (boxHeight - contentHeight * scale) / 2 };
}

export interface DragMove {
  move(dx: number, dy: number): void;
  end?(): void;
}

interface DragState {
  pointerX: number;
  pointerY: number;
  origin: Transform;
  target: Element | null;
  moved: boolean;
  move: DragMove | null;
}

export class PanZoom {
  private transform: Transform = { scale: 1, tx: 0, ty: 0 };
  private drag: DragState | null = null;

  constructor(
    private readonly surface: HTMLElement,
    private readonly apply: (transform: Transform, animate: boolean) => void,
    private readonly onTap: (target: Element) => void = () => undefined,
    private readonly grab: (target: Element, clientX: number, clientY: number) => DragMove | null = () => null,
  ) {
    surface.addEventListener('wheel', (event) => this.onWheel(event), { passive: false });
    surface.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    surface.addEventListener('pointermove', (event) => this.onPointerMove(event));
    surface.addEventListener('pointerup', (event) => this.onPointerUp(event));
    surface.addEventListener('pointercancel', (event) => this.onPointerUp(event));
  }

  get current(): Transform {
    return this.transform;
  }

  set(transform: Transform, animate = false): void {
    this.transform = transform;
    this.apply(transform, animate);
  }

  panBy(dx: number, dy: number): void {
    this.set({ ...this.transform, tx: this.transform.tx + dx, ty: this.transform.ty + dy }, true);
  }

  zoomBy(factor: number): void {
    const box = this.surface.getBoundingClientRect();
    this.set(zoomAround(this.transform, factor, box.width / 2, box.height / 2), true);
  }

  private onWheel(event: WheelEvent): void {
    event.preventDefault();
    const box = this.surface.getBoundingClientRect();
    if (event.shiftKey || (!event.ctrlKey && Math.abs(event.deltaX) > Math.abs(event.deltaY))) {
      this.set({ ...this.transform, tx: this.transform.tx - event.deltaX - (event.shiftKey ? event.deltaY : 0) });
      return;
    }
    const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
    this.set(zoomAround(this.transform, factor, event.clientX - box.left, event.clientY - box.top));
  }

  private onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 && event.button !== 1) return;
    const target = event.button === 0 ? (event.target as Element) : null;
    const move = target ? this.grab(target, event.clientX, event.clientY) : null;
    this.drag = { pointerX: event.clientX, pointerY: event.clientY, origin: this.transform, target, moved: false, move };
  }

  private onPointerMove(event: PointerEvent): void {
    if (!this.drag) return;
    const { origin, pointerX, pointerY } = this.drag;
    if (!this.drag.moved && Math.hypot(event.clientX - pointerX, event.clientY - pointerY) < TAP_SLOP) return;
    if (!this.drag.moved) {
      this.surface.setPointerCapture(event.pointerId);
      this.surface.classList.add(this.drag.move ? 'is-dragging' : 'is-panning');
    }
    this.drag.moved = true;
    if (this.drag.move) {
      this.drag.move.move((event.clientX - pointerX) / origin.scale, (event.clientY - pointerY) / origin.scale);
      return;
    }
    this.set({ ...origin, tx: origin.tx + event.clientX - pointerX, ty: origin.ty + event.clientY - pointerY });
  }

  private onPointerUp(event: PointerEvent): void {
    if (!this.drag) return;
    const tapped = !this.drag.moved && event.type === 'pointerup' ? this.drag.target : null;
    if (this.drag.moved) this.drag.move?.end?.();
    this.drag = null;
    this.surface.classList.remove('is-panning', 'is-dragging');
    if (this.surface.hasPointerCapture(event.pointerId)) this.surface.releasePointerCapture(event.pointerId);
    if (tapped) this.onTap(tapped);
  }
}
