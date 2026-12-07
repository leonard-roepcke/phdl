import { formatHex, parseHex } from '../util/hex';
import type { WaveStore } from './store';

export const NAME_COLUMN = 176;
export const RULER_HEIGHT = 26;
export const ROW_HEIGHT = 30;

const COLORS = {
  background: '#0d0f15',
  rowAlt: 'rgba(255,255,255,0.014)',
  grid: 'rgba(255,255,255,0.045)',
  separator: 'rgba(255,255,255,0.06)',
  text: '#c9cfdc',
  textDim: '#6b7386',
  high: '#3ee6a8',
  highFill: 'rgba(62,230,168,0.10)',
  low: '#3e8f73',
  bus: '#8c9bff',
  busFill: 'rgba(124,140,255,0.10)',
  busText: '#dfe3ff',
  cursor: '#f5c451',
  ruler: '#11141c',
  scrollThumb: 'rgba(255,255,255,0.16)',
};

export interface WaveViewport {
  width: number;
  height: number;
  pxPerSample: number;
  firstSample: number;
  scrollRow: number;
  hoverSample: number | null;
}

export function visibleRows(height: number): number {
  return Math.max(1, Math.floor((height - RULER_HEIGHT) / ROW_HEIGHT));
}

function tickStep(pxPerSample: number): number {
  const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
  return steps.find((step) => step * pxPerSample >= 72) ?? 10000;
}

function sampleX(index: number, view: WaveViewport): number {
  return NAME_COLUMN + (index - view.firstSample) * view.pxPerSample;
}

function drawRuler(ctx: CanvasRenderingContext2D, store: WaveStore, view: WaveViewport): void {
  ctx.fillStyle = COLORS.ruler;
  ctx.fillRect(0, 0, view.width, RULER_HEIGHT);
  const step = tickStep(view.pxPerSample);
  const first = Math.max(store.base, Math.floor(view.firstSample / step) * step);
  const last = view.firstSample + (view.width - NAME_COLUMN) / view.pxPerSample;
  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.textBaseline = 'middle';
  for (let index = first; index <= last; index += step) {
    const posX = Math.round(sampleX(index, view)) + 0.5;
    if (posX < NAME_COLUMN) continue;
    ctx.fillStyle = COLORS.grid;
    ctx.fillRect(posX, RULER_HEIGHT, 1, view.height - RULER_HEIGHT);
    ctx.fillStyle = COLORS.textDim;
    ctx.fillRect(posX, RULER_HEIGHT - 6, 1, 6);
    const sample = store.samples[index - store.base];
    if (sample) ctx.fillText(`${sample.cycle}`, posX + 4, RULER_HEIGHT / 2);
  }
  ctx.fillStyle = COLORS.separator;
  ctx.fillRect(0, RULER_HEIGHT - 1, view.width, 1);
}

function valueAt(store: WaveStore, index: number, row: number): string {
  return store.samples[index - store.base]?.v[row] ?? '0x0';
}

function drawBitTrace(ctx: CanvasRenderingContext2D, store: WaveStore, view: WaveViewport, row: number, top: number, range: [number, number]): void {
  const highY = top + 7;
  const lowY = top + ROW_HEIGHT - 7;
  ctx.beginPath();
  let previousY: number | null = null;
  for (let index = range[0]; index < range[1]; index++) {
    const startX = Math.max(NAME_COLUMN, sampleX(index, view));
    const endX = sampleX(index + 1, view);
    const high = parseHex(valueAt(store, index, row)) !== 0n;
    const posY = high ? highY : lowY;
    if (high) {
      ctx.fillStyle = COLORS.highFill;
      ctx.fillRect(startX, highY, endX - startX, lowY - highY);
    }
    if (previousY === null) ctx.moveTo(startX, posY);
    else if (previousY !== posY) ctx.lineTo(startX, posY);
    ctx.lineTo(endX, posY);
    previousY = posY;
  }
  ctx.strokeStyle = COLORS.high;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function busSegments(store: WaveStore, row: number, range: [number, number]): { start: number; end: number; value: string }[] {
  const segments: { start: number; end: number; value: string }[] = [];
  for (let index = range[0]; index < range[1]; index++) {
    const value = valueAt(store, index, row);
    const last = segments.at(-1);
    if (last && last.value === value) last.end = index + 1;
    else segments.push({ start: index, end: index + 1, value });
  }
  return segments;
}

function drawBusSegment(ctx: CanvasRenderingContext2D, startX: number, endX: number, top: number, label: string): void {
  const upper = top + 6;
  const lower = top + ROW_HEIGHT - 6;
  const mid = (upper + lower) / 2;
  const slant = Math.min(4, (endX - startX) / 2);
  ctx.beginPath();
  ctx.moveTo(startX, mid);
  ctx.lineTo(startX + slant, upper);
  ctx.lineTo(endX - slant, upper);
  ctx.lineTo(endX, mid);
  ctx.lineTo(endX - slant, lower);
  ctx.lineTo(startX + slant, lower);
  ctx.closePath();
  ctx.fillStyle = COLORS.busFill;
  ctx.fill();
  ctx.strokeStyle = COLORS.bus;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  const room = endX - startX - 10;
  if (room < 14) return;
  ctx.fillStyle = COLORS.busText;
  ctx.font = '500 11px "JetBrains Mono", monospace';
  const text = fitText(ctx, label, room);
  if (text) ctx.fillText(text, (startX + endX) / 2 - ctx.measureText(text).width / 2, mid + 0.5);
}

function fitText(ctx: CanvasRenderingContext2D, text: string, room: number): string {
  if (ctx.measureText(text).width <= room) return text;
  for (let length = text.length - 1; length > 0; length--) {
    const candidate = text.slice(0, length) + '…';
    if (ctx.measureText(candidate).width <= room) return candidate;
  }
  return '';
}

function drawBusTrace(ctx: CanvasRenderingContext2D, store: WaveStore, view: WaveViewport, row: number, top: number, range: [number, number]): void {
  const width = store.widths[row];
  for (const segment of busSegments(store, row, range)) {
    const startX = sampleX(segment.start, view);
    const endX = sampleX(segment.end, view);
    const label = formatHex(parseHex(segment.value), width).replace(/^0x/, '');
    drawBusSegment(ctx, startX, endX, top, label);
  }
}

function drawNames(ctx: CanvasRenderingContext2D, store: WaveStore, view: WaveViewport, rows: number[]): void {
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, RULER_HEIGHT, NAME_COLUMN, view.height - RULER_HEIGHT);
  ctx.textBaseline = 'middle';
  const hoverIndex = view.hoverSample ?? store.base + store.samples.length - 1;
  rows.forEach((row, slot) => {
    const middle = RULER_HEIGHT + slot * ROW_HEIGHT + ROW_HEIGHT / 2;
    const width = store.widths[row];
    ctx.font = '500 12px Inter, sans-serif';
    ctx.fillStyle = COLORS.text;
    ctx.fillText(store.signals[row], 14, middle);
    const nameWidth = ctx.measureText(store.signals[row]).width;
    if (width > 1) {
      ctx.font = '400 10px "JetBrains Mono", monospace';
      ctx.fillStyle = COLORS.textDim;
      ctx.fillText(`[${width}]`, 18 + nameWidth, middle);
    }
    const text = formatHex(parseHex(valueAt(store, hoverIndex, row)), width).replace(/^0x/, '');
    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.fillStyle = view.hoverSample !== null ? COLORS.cursor : COLORS.textDim;
    ctx.fillText(text, NAME_COLUMN - 12 - ctx.measureText(text).width, middle);
  });
  ctx.fillStyle = COLORS.ruler;
  ctx.fillRect(0, 0, NAME_COLUMN, RULER_HEIGHT - 1);
  ctx.font = '600 9.5px Inter, sans-serif';
  ctx.fillStyle = COLORS.textDim;
  ctx.fillText('SIGNAL', 14, RULER_HEIGHT / 2);
  ctx.fillText('VALUE', NAME_COLUMN - 12 - ctx.measureText('VALUE').width, RULER_HEIGHT / 2);
  ctx.fillStyle = COLORS.separator;
  ctx.fillRect(NAME_COLUMN - 1, 0, 1, view.height);
}

function drawCursor(ctx: CanvasRenderingContext2D, store: WaveStore, view: WaveViewport): void {
  if (view.hoverSample === null) return;
  const posX = Math.round(sampleX(view.hoverSample + 0.5, view)) + 0.5;
  if (posX < NAME_COLUMN) return;
  ctx.fillStyle = 'rgba(245,196,81,0.07)';
  ctx.fillRect(sampleX(view.hoverSample, view), RULER_HEIGHT, view.pxPerSample, view.height - RULER_HEIGHT);
  ctx.fillStyle = COLORS.cursor;
  ctx.fillRect(posX - 0.5, RULER_HEIGHT, 1, view.height - RULER_HEIGHT);
  const sample = store.samples[view.hoverSample - store.base];
  const label = sample ? `cycle ${sample.cycle}` : '';
  ctx.font = '600 10px "JetBrains Mono", monospace';
  const labelWidth = ctx.measureText(label).width + 12;
  const left = Math.min(view.width - labelWidth - 4, posX - labelWidth / 2);
  ctx.beginPath();
  ctx.roundRect(left, 4, labelWidth, RULER_HEIGHT - 8, 4);
  ctx.fill();
  ctx.fillStyle = '#1a1406';
  ctx.fillText(label, left + 6, RULER_HEIGHT / 2);
}

export function drawWaves(ctx: CanvasRenderingContext2D, store: WaveStore, view: WaveViewport): void {
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, view.width, view.height);
  const rowsShown = visibleRows(view.height);
  const rows = store.signals.map((_name, i) => i).slice(view.scrollRow, view.scrollRow + rowsShown + 1);
  const end = store.base + store.samples.length;
  const firstIndex = Math.max(store.base, Math.floor(view.firstSample));
  const lastIndex = Math.min(end, Math.ceil(view.firstSample + (view.width - NAME_COLUMN) / view.pxPerSample) + 1);
  rows.forEach((_row, slot) => {
    if (slot % 2 === 1) {
      ctx.fillStyle = COLORS.rowAlt;
      ctx.fillRect(0, RULER_HEIGHT + slot * ROW_HEIGHT, view.width, ROW_HEIGHT);
    }
  });
  drawRuler(ctx, store, view);
  ctx.save();
  ctx.beginPath();
  ctx.rect(NAME_COLUMN, RULER_HEIGHT, view.width - NAME_COLUMN, view.height - RULER_HEIGHT);
  ctx.clip();
  ctx.textBaseline = 'middle';
  rows.forEach((row, slot) => {
    const top = RULER_HEIGHT + slot * ROW_HEIGHT;
    if (lastIndex <= firstIndex) return;
    if (store.widths[row] === 1) drawBitTrace(ctx, store, view, row, top, [firstIndex, lastIndex]);
    else drawBusTrace(ctx, store, view, row, top, [firstIndex, lastIndex]);
  });
  ctx.restore();
  drawCursor(ctx, store, view);
  drawNames(ctx, store, view, rows);
  drawScrollbar(ctx, store.signals.length, view);
}

export function maxScrollRow(signalCount: number, height: number): number {
  return Math.max(0, signalCount - visibleRows(height));
}

function drawScrollbar(ctx: CanvasRenderingContext2D, signalCount: number, view: WaveViewport): void {
  const hidden = maxScrollRow(signalCount, view.height);
  if (hidden === 0) return;
  const track = view.height - RULER_HEIGHT - 8;
  const thumb = Math.max(18, (track * (signalCount - hidden)) / signalCount);
  const top = RULER_HEIGHT + 4 + ((track - thumb) * view.scrollRow) / hidden;
  ctx.fillStyle = COLORS.scrollThumb;
  ctx.beginPath();
  ctx.roundRect(view.width - 7, top, 4, thumb, 2);
  ctx.fill();
}
