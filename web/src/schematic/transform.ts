export interface Transform {
  scale: number;
  tx: number;
  ty: number;
}

const MIN_SCALE = 0.15;
const MAX_SCALE = 3;

export interface Point {
  x: number;
  y: number;
}

export type Pair = [Point, Point];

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

const middle = ([first, second]: Pair): Point => ({ x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 });
const spread = ([first, second]: Pair): number => Math.max(1, Math.hypot(first.x - second.x, first.y - second.y));

export function pinched(origin: Transform, from: Pair, to: Pair): Transform {
  const start = middle(from);
  const end = middle(to);
  const zoomed = zoomAround(origin, spread(to) / spread(from), start.x, start.y);
  return { ...zoomed, tx: zoomed.tx + end.x - start.x, ty: zoomed.ty + end.y - start.y };
}
