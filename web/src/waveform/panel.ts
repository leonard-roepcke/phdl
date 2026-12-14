import type { HistoryChunk } from '../engine/types';
import { el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import { drawWaves, maxScrollRow, NAME_COLUMN, type WaveViewport } from './draw';
import { onThemeChange } from './palette';
import { appendChunk, emptyStore, type WaveStore } from './store';

const MIN_PX = 0.05;
const MAX_PX = 120;

export class WaveformPanel {
  readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly countLabel: HTMLElement;
  private readonly followButton: HTMLButtonElement;
  private readonly emptyState: HTMLElement;
  private store: WaveStore = emptyStore();
  private pxPerSample = 22;
  private firstSample = 0;
  private scrollRow = 0;
  private hoverSample: number | null = null;
  private follow = true;
  private dirty = true;
  private drag: { pointerX: number; first: number } | null = null;

  constructor() {
    this.canvas = el('canvas', { class: 'wave-canvas' });
    this.countLabel = el('span', { class: 'panel-meta', text: '0 samples' });
    this.followButton = el('button', { class: 'chip-toggle is-on', text: 'Follow', title: 'Keep the newest sample in view', on: { click: () => this.setFollow(!this.follow) } });
    this.emptyState = el('div', { class: 'wave-empty' }, [icon(ICONS.wave), el('span', { text: 'Step or run the clock to record a waveform' })]);
    const body = el('div', { class: 'wave-body' }, [this.canvas, this.emptyState]);
    this.root = el('section', { class: 'panel waveform', attrs: { tabindex: '-1' } }, [this.header(), body]);
    this.bindEvents(body);
    new ResizeObserver(() => this.onResize()).observe(body);
    onThemeChange(() => this.markDirty());
    requestAnimationFrame(() => this.frame());
  }

  clear(): void {
    this.store = emptyStore();
    this.firstSample = 0;
    this.setFollow(true);
    this.markDirty();
  }

  append(chunk: HistoryChunk): void {
    this.store = appendChunk(this.store, chunk);
    this.countLabel.textContent = `${this.store.samples.length.toLocaleString()} samples`;
    if (this.follow) this.scrollToEnd();
    this.markDirty();
  }

  zoom(factor: number, anchorX?: number): void {
    const plotWidth = this.plotWidth();
    const anchor = anchorX ?? plotWidth / 2;
    const anchorSample = this.firstSample + anchor / this.pxPerSample;
    this.pxPerSample = Math.min(MAX_PX, Math.max(MIN_PX, this.pxPerSample * factor));
    this.firstSample = anchorSample - anchor / this.pxPerSample;
    if (this.follow) this.scrollToEnd();
    this.clampScroll();
    this.markDirty();
  }

  fitAll(): void {
    const count = Math.max(1, this.store.samples.length);
    this.pxPerSample = Math.min(MAX_PX, Math.max(MIN_PX, this.plotWidth() / count));
    this.firstSample = this.store.base;
    this.markDirty();
  }

  private header(): HTMLElement {
    const button = (markup: string, title: string, action: () => void) =>
      el('button', { class: 'icon-button sm', title, on: { click: action } }, [icon(markup)]);
    return el('header', { class: 'panel-header' }, [
      el('div', { class: 'panel-title' }, [icon(ICONS.wave), el('span', { text: 'Waveform' })]),
      this.countLabel,
      el('div', { class: 'panel-actions' }, [
        this.followButton,
        button(ICONS.minus, 'Zoom out (Ctrl+wheel)', () => this.zoom(1 / 1.5)),
        button(ICONS.plus, 'Zoom in (Ctrl+wheel)', () => this.zoom(1.5)),
        button(ICONS.fit, 'Fit all samples', () => { this.setFollow(false); this.fitAll(); }),
      ]),
    ]);
  }

  private bindEvents(body: HTMLElement): void {
    body.addEventListener('wheel', (event) => this.onWheel(event), { passive: false });
    body.addEventListener('pointermove', (event) => this.onPointerMove(event));
    body.addEventListener('pointerleave', () => { this.hoverSample = null; this.markDirty(); });
    body.addEventListener('pointerdown', (event) => {
      this.drag = { pointerX: event.clientX, first: this.firstSample };
      body.setPointerCapture(event.pointerId);
    });
    body.addEventListener('pointerup', () => { this.drag = null; });
  }

  private onWheel(event: WheelEvent): void {
    event.preventDefault();
    const box = this.canvas.getBoundingClientRect();
    if (event.ctrlKey || event.metaKey) {
      this.setFollow(false);
      this.zoom(Math.exp(-event.deltaY * 0.004), event.clientX - box.left - NAME_COLUMN);
      return;
    }
    const horizontal = event.shiftKey ? event.deltaY : event.deltaX;
    const lastRow = maxScrollRow(this.store.signals.length, box.height);
    if (horizontal !== 0 || lastRow === 0) {
      this.panBy((horizontal || event.deltaY) / this.pxPerSample);
      return;
    }
    this.scrollRow = Math.max(0, Math.min(lastRow, this.scrollRow + Math.sign(event.deltaY)));
    this.markDirty();
  }

  private panBy(samples: number): void {
    this.setFollow(false);
    this.firstSample += samples;
    this.clampScroll();
    this.markDirty();
  }

  private onPointerMove(event: PointerEvent): void {
    const box = this.canvas.getBoundingClientRect();
    if (this.drag) {
      this.setFollow(false);
      this.firstSample = this.drag.first - (event.clientX - this.drag.pointerX) / this.pxPerSample;
      this.clampScroll();
    }
    const plotX = event.clientX - box.left - NAME_COLUMN;
    const index = Math.floor(this.firstSample + plotX / this.pxPerSample);
    const end = this.store.base + this.store.samples.length;
    this.hoverSample = plotX >= 0 && index >= this.store.base && index < end ? index : null;
    this.markDirty();
  }

  private setFollow(follow: boolean): void {
    this.follow = follow;
    this.followButton.classList.toggle('is-on', follow);
    if (follow) this.scrollToEnd();
    this.markDirty();
  }

  private onResize(): void {
    if (this.follow) this.scrollToEnd();
    this.markDirty();
  }

  private scrollToEnd(): void {
    const end = this.store.base + this.store.samples.length;
    this.firstSample = Math.max(this.store.base, end - this.plotWidth() / this.pxPerSample + 0.5);
  }

  private clampScroll(): void {
    const end = this.store.base + this.store.samples.length;
    const span = this.plotWidth() / this.pxPerSample;
    this.firstSample = Math.max(this.store.base - span * 0.25, Math.min(this.firstSample, end - span * 0.5));
  }

  private plotWidth(): number {
    return Math.max(10, this.canvas.clientWidth - NAME_COLUMN - 8);
  }

  private markDirty(): void {
    this.dirty = true;
  }

  private frame(): void {
    requestAnimationFrame(() => this.frame());
    if (!this.dirty) return;
    this.dirty = false;
    this.render();
  }

  private render(): void {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width === 0 || height === 0) return;
    const ratio = window.devicePixelRatio || 1;
    if (this.canvas.width !== Math.round(width * ratio) || this.canvas.height !== Math.round(height * ratio)) {
      this.canvas.width = Math.round(width * ratio);
      this.canvas.height = Math.round(height * ratio);
    }
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.emptyState.classList.toggle('is-visible', this.store.samples.length === 0);
    this.scrollRow = Math.min(this.scrollRow, maxScrollRow(this.store.signals.length, height));
    const view: WaveViewport = { width, height, pxPerSample: this.pxPerSample, firstSample: this.firstSample, scrollRow: this.scrollRow, hoverSample: this.hoverSample };
    drawWaves(ctx, this.store, view);
  }
}
