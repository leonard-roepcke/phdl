import { pinched, zoomAround, type Pair, type Point, type Transform } from './transform.ts';

const TAP_SLOP = 4;
const TOUCH_SLOP = 10;

export interface DragMove {
  move(dx: number, dy: number): void;
  end?(): void;
  cancel?(): void;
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
  private readonly fingers = new Map<number, Point>();
  private pinch: { origin: Transform; from: Pair } | null = null;

  constructor(
    private readonly surface: HTMLElement,
    private readonly apply: (transform: Transform, animate: boolean) => void,
    private readonly onTap: (target: Element) => void = () => undefined,
    private readonly grab: (target: Element, clientX: number, clientY: number, touch: boolean) => DragMove | null = () => null,
    private readonly limit: (transform: Transform) => Transform = (transform) => transform,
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
    this.transform = this.limit(transform);
    this.apply(this.transform, animate);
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
    if (event.pointerType === 'touch' && this.addFinger(event)) return;
    const target = event.button === 0 ? (event.target as Element) : null;
    const move = target ? this.grab(target, event.clientX, event.clientY, event.pointerType === 'touch') : null;
    this.drag = { pointerX: event.clientX, pointerY: event.clientY, origin: this.transform, target, moved: false, move };
  }

  private addFinger(event: PointerEvent): boolean {
    if (event.isPrimary) this.fingers.clear();
    this.fingers.set(event.pointerId, this.local(event));
    if (this.fingers.size === 1) {
      this.pinch = null;
      return false;
    }
    this.cancelDrag();
    this.surface.setPointerCapture(event.pointerId);
    if (this.fingers.size === 2) this.pinch = { origin: this.transform, from: this.fingerPair() };
    return true;
  }

  private local(event: PointerEvent): Point {
    const box = this.surface.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  private fingerPair(): Pair {
    const [first, second] = [...this.fingers.values()];
    return [first, second];
  }

  private cancelDrag(): void {
    if (this.drag?.moved) (this.drag.move?.cancel ?? this.drag.move?.end)?.();
    this.drag = null;
    this.surface.classList.remove('is-panning', 'is-dragging');
  }

  private liftFinger(event: PointerEvent): void {
    if (this.fingers.delete(event.pointerId) && this.fingers.size < 2) this.pinch = null;
  }

  private onPointerMove(event: PointerEvent): void {
    if (this.fingers.has(event.pointerId)) this.fingers.set(event.pointerId, this.local(event));
    if (this.pinch) {
      this.set(pinched(this.pinch.origin, this.pinch.from, this.fingerPair()));
      return;
    }
    if (!this.drag) return;
    const { origin, pointerX, pointerY } = this.drag;
    if (!this.drag.moved && Math.hypot(event.clientX - pointerX, event.clientY - pointerY) < (event.pointerType === 'touch' ? TOUCH_SLOP : TAP_SLOP)) return;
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
    this.liftFinger(event);
    if (event.type === 'pointercancel') this.cancelDrag();
    if (!this.drag) return;
    const tapped = this.drag.moved ? null : this.drag.target;
    if (this.drag.moved) this.drag.move?.end?.();
    this.drag = null;
    this.surface.classList.remove('is-panning', 'is-dragging');
    if (this.surface.hasPointerCapture(event.pointerId)) this.surface.releasePointerCapture(event.pointerId);
    if (tapped) this.onTap(tapped);
  }
}
