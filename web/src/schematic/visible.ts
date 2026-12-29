import type { Transform } from './transform.ts';

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Spot {
  x: number;
  y: number;
}

const EDGE = 40;
const CURVE_STEPS = 6;

function curvePoint(from: Spot, bendFrom: Spot, bendTo: Spot, to: Spot, progress: number): Spot {
  const rest = 1 - progress;
  const mix = (axis: 'x' | 'y') => rest ** 3 * from[axis] + 3 * rest ** 2 * progress * bendFrom[axis] + 3 * rest * progress ** 2 * bendTo[axis] + progress ** 3 * to[axis];
  return { x: mix('x'), y: mix('y') };
}

function pathPoints(path: string): Spot[] {
  const commands = path.match(/[MCL][^MCL]*/g) ?? [];
  return commands.reduce<Spot[]>((points, command) => {
    const spots = command.slice(1).trim().split(/\s+/).map((pair) => {
      const [x, y] = pair.split(',').map(Number);
      return { x, y };
    });
    if (command[0] !== 'C') return [...points, ...spots];
    const from = points[points.length - 1];
    const curve = Array.from({ length: CURVE_STEPS }, (_, i) => curvePoint(from, spots[0], spots[1], spots[2], (i + 1) / CURVE_STEPS));
    return [...points, ...curve];
  }, []);
}

export function wireBoxes(path: string): Box[] {
  const points = pathPoints(path);
  return points.slice(1).map((point, i) => ({
    left: Math.min(point.x, points[i].x),
    top: Math.min(point.y, points[i].y),
    width: Math.abs(point.x - points[i].x),
    height: Math.abs(point.y - points[i].y),
  }));
}

export function boundsOf(boxes: Box[], margin: number): Box {
  const extreme = (pick: (box: Box) => number, better: (one: number, other: number) => number) => boxes.reduce((best, box) => better(best, pick(box)), pick(boxes[0] ?? { left: 0, top: 0, width: 0, height: 0 }));
  const left = extreme((box) => box.left, Math.min) - margin;
  const top = extreme((box) => box.top, Math.min) - margin;
  const right = extreme((box) => box.left + box.width, Math.max) + margin;
  const bottom = extreme((box) => box.top + box.height, Math.max) + margin;
  return { left, top, width: right - left, height: bottom - top };
}

function shiftIntoView(low: number, high: number, size: number): number {
  const edge = Math.min(EDGE, size / 4);
  if (high < edge) return edge - high;
  return low > size - edge ? size - edge - low : 0;
}

export function keepVisible(transform: Transform, boxes: Box[], width: number, height: number): Transform {
  const { scale, tx, ty } = transform;
  let nearest: Spot | null = null;
  for (const box of boxes) {
    const left = box.left * scale + tx;
    const top = box.top * scale + ty;
    const shift = { x: shiftIntoView(left, left + box.width * scale, width), y: shiftIntoView(top, top + box.height * scale, height) };
    if (shift.x === 0 && shift.y === 0) return transform;
    if (!nearest || Math.hypot(shift.x, shift.y) < Math.hypot(nearest.x, nearest.y)) nearest = shift;
  }
  return nearest ? { scale, tx: tx + nearest.x, ty: ty + nearest.y } : transform;
}
