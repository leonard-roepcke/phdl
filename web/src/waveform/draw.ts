import { formatHex, parseHex } from '../util/hex';
import type { WaveStore } from './store';
import { wavePalette, type Paint, type WavePalette } from './palette';

export const NAME_COLUMN = 176;
export const RULER_HEIGHT = 26;
export const ROW_HEIGHT = 30;

function useFill(ctx: CanvasRenderingContext2D, paint: Paint): void {
  ctx.fillStyle = paint.color;
  ctx.globalAlpha = paint.alpha;
}

function useStroke(ctx: CanvasRenderingContext2D, paint: Paint): void {
  ctx.strokeStyle = paint.color;
  ctx.globalAlpha = paint.alpha;
}

function font(weight: number, size: number, family: string): string {
  return `${weight} ${size}px ${family}`;
}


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

function drawRuler(ctx: CanvasRenderingContext2D, palette: WavePalette, store: WaveStore, view: WaveViewport): void {
  useFill(ctx, palette.ruler);
  ctx.fillRect(0, 0, view.width, RULER_HEIGHT);
  const step = tickStep(view.pxPerSample);
  const first = Math.max(store.base, Math.floor(view.firstSample / step) * step);
  const last = view.firstSample + (view.width - NAME_COLUMN) / view.pxPerSample;
  ctx.font = font(500, 10, palette.fontMono);
  ctx.textBaseline = 'middle';
  for (let index = first; index <= last; index += step) {
    const posX = Math.round(sampleX(index, view)) + 0.5;
    if (posX < NAME_COLUMN) continue;
    useFill(ctx, palette.grid);
    ctx.fillRect(posX, RULER_HEIGHT, 1, view.height - RULER_HEIGHT);
    useFill(ctx, palette.textDim);
    ctx.fillRect(posX, RULER_HEIGHT - 6, 1, 6);
    const sample = store.samples[index - store.base];
    if (sample) ctx.fillText(`${sample.cycle}`, posX + 4, RULER_HEIGHT / 2);
  }
  useFill(ctx, palette.separator);
  ctx.fillRect(0, RULER_HEIGHT - 1, view.width, 1);
}

function valueAt(store: WaveStore, index: number, row: number): string {
  return store.samples[index - store.base]?.v[row] ?? '0x0';
}

function drawBitTrace(ctx: CanvasRenderingContext2D, palette: WavePalette, store: WaveStore, view: WaveViewport, row: number, top: number, range: [number, number]): void {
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
      useFill(ctx, palette.highFill);
      ctx.fillRect(startX, highY, endX - startX, lowY - highY);
    }
    if (previousY === null) ctx.moveTo(startX, posY);
    else if (previousY !== posY) ctx.lineTo(startX, posY);
    ctx.lineTo(endX, posY);
    previousY = posY;
  }
  useStroke(ctx, palette.high);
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

function drawBusSegment(ctx: CanvasRenderingContext2D, palette: WavePalette, startX: number, endX: number, top: number, label: string): void {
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
  useFill(ctx, palette.busFill);
  ctx.fill();
  useStroke(ctx, palette.bus);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  const room = endX - startX - 10;
  if (room < 14) return;
  useFill(ctx, palette.busText);
  ctx.font = font(500, 11, palette.fontMono);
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

function drawBusTrace(ctx: CanvasRenderingContext2D, palette: WavePalette, store: WaveStore, view: WaveViewport, row: number, top: number, range: [number, number]): void {
  const width = store.widths[row];
  for (const segment of busSegments(store, row, range)) {
    const startX = sampleX(segment.start, view);
    const endX = sampleX(segment.end, view);
    const label = formatHex(parseHex(segment.value), width).replace(/^0x/, '');
    drawBusSegment(ctx, palette, startX, endX, top, label);
  }
}

function drawNames(ctx: CanvasRenderingContext2D, palette: WavePalette, store: WaveStore, view: WaveViewport, rows: number[]): void {
  useFill(ctx, palette.background);
  ctx.fillRect(0, RULER_HEIGHT, NAME_COLUMN, view.height - RULER_HEIGHT);
  ctx.textBaseline = 'middle';
  const hoverIndex = view.hoverSample ?? store.base + store.samples.length - 1;
  rows.forEach((row, slot) => {
    const middle = RULER_HEIGHT + slot * ROW_HEIGHT + ROW_HEIGHT / 2;
    const width = store.widths[row];
    ctx.font = font(500, 12, palette.fontSans);
    useFill(ctx, palette.text);
    ctx.fillText(store.signals[row], 14, middle);
    const nameWidth = ctx.measureText(store.signals[row]).width;
    if (width > 1) {
      ctx.font = font(400, 10, palette.fontMono);
      useFill(ctx, palette.textDim);
      ctx.fillText(`[${width}]`, 18 + nameWidth, middle);
    }
    const text = formatHex(parseHex(valueAt(store, hoverIndex, row)), width).replace(/^0x/, '');
    ctx.font = font(500, 11, palette.fontMono);
    useFill(ctx, view.hoverSample !== null ? palette.cursor : palette.textDim);
    ctx.fillText(text, NAME_COLUMN - 12 - ctx.measureText(text).width, middle);
  });
  useFill(ctx, palette.ruler);
  ctx.fillRect(0, 0, NAME_COLUMN, RULER_HEIGHT - 1);
  ctx.font = font(600, 9.5, palette.fontSans);
  useFill(ctx, palette.textDim);
  ctx.fillText('SIGNAL', 14, RULER_HEIGHT / 2);
  ctx.fillText('VALUE', NAME_COLUMN - 12 - ctx.measureText('VALUE').width, RULER_HEIGHT / 2);
  useFill(ctx, palette.separator);
  ctx.fillRect(NAME_COLUMN - 1, 0, 1, view.height);
}

function drawCursor(ctx: CanvasRenderingContext2D, palette: WavePalette, store: WaveStore, view: WaveViewport): void {
  if (view.hoverSample === null) return;
  const posX = Math.round(sampleX(view.hoverSample + 0.5, view)) + 0.5;
  if (posX < NAME_COLUMN) return;
  useFill(ctx, palette.cursorBand);
  ctx.fillRect(sampleX(view.hoverSample, view), RULER_HEIGHT, view.pxPerSample, view.height - RULER_HEIGHT);
  useFill(ctx, palette.cursor);
  ctx.fillRect(posX - 0.5, RULER_HEIGHT, 1, view.height - RULER_HEIGHT);
  const sample = store.samples[view.hoverSample - store.base];
  const label = sample ? `cycle ${sample.cycle}` : '';
  ctx.font = font(600, 10, palette.fontMono);
  const labelWidth = ctx.measureText(label).width + 12;
  const left = Math.min(view.width - labelWidth - 4, posX - labelWidth / 2);
  ctx.beginPath();
  ctx.roundRect(left, 4, labelWidth, RULER_HEIGHT - 8, 4);
  ctx.fill();
  useFill(ctx, palette.cursorText);
  ctx.fillText(label, left + 6, RULER_HEIGHT / 2);
}

export function drawWaves(ctx: CanvasRenderingContext2D, store: WaveStore, view: WaveViewport): void {
  const palette = wavePalette();
  useFill(ctx, palette.background);
  ctx.fillRect(0, 0, view.width, view.height);
  const rowsShown = visibleRows(view.height);
  const rows = store.signals.map((_name, i) => i).slice(view.scrollRow, view.scrollRow + rowsShown + 1);
  const end = store.base + store.samples.length;
  const firstIndex = Math.max(store.base, Math.floor(view.firstSample));
  const lastIndex = Math.min(end, Math.ceil(view.firstSample + (view.width - NAME_COLUMN) / view.pxPerSample) + 1);
  rows.forEach((_row, slot) => {
    if (slot % 2 === 1) {
      useFill(ctx, palette.rowAlt);
      ctx.fillRect(0, RULER_HEIGHT + slot * ROW_HEIGHT, view.width, ROW_HEIGHT);
    }
  });
  drawRuler(ctx, palette, store, view);
  ctx.save();
  ctx.beginPath();
  ctx.rect(NAME_COLUMN, RULER_HEIGHT, view.width - NAME_COLUMN, view.height - RULER_HEIGHT);
  ctx.clip();
  ctx.textBaseline = 'middle';
  rows.forEach((row, slot) => {
    const top = RULER_HEIGHT + slot * ROW_HEIGHT;
    if (lastIndex <= firstIndex) return;
    if (store.widths[row] === 1) drawBitTrace(ctx, palette, store, view, row, top, [firstIndex, lastIndex]);
    else drawBusTrace(ctx, palette, store, view, row, top, [firstIndex, lastIndex]);
  });
  ctx.restore();
  drawCursor(ctx, palette, store, view);
  drawNames(ctx, palette, store, view, rows);
  drawScrollbar(ctx, palette, store.signals.length, view);
  ctx.globalAlpha = 1;
}

export function maxScrollRow(signalCount: number, height: number): number {
  return Math.max(0, signalCount - visibleRows(height));
}

function drawScrollbar(ctx: CanvasRenderingContext2D, palette: WavePalette, signalCount: number, view: WaveViewport): void {
  const hidden = maxScrollRow(signalCount, view.height);
  if (hidden === 0) return;
  const track = view.height - RULER_HEIGHT - 8;
  const thumb = Math.max(18, (track * (signalCount - hidden)) / signalCount);
  const top = RULER_HEIGHT + 4 + ((track - thumb) * view.scrollRow) / hidden;
  useFill(ctx, palette.scrollThumb);
  ctx.beginPath();
  ctx.roundRect(view.width - 7, top, 4, thumb, 2);
  ctx.fill();
}
