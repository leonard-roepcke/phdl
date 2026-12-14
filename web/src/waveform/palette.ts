export interface Paint {
  color: string;
  alpha: number;
}

export interface WavePalette {
  background: Paint;
  ruler: Paint;
  rowAlt: Paint;
  grid: Paint;
  separator: Paint;
  text: Paint;
  textDim: Paint;
  high: Paint;
  highFill: Paint;
  low: Paint;
  bus: Paint;
  busFill: Paint;
  busText: Paint;
  cursor: Paint;
  cursorBand: Paint;
  cursorText: Paint;
  scrollThumb: Paint;
  fontSans: string;
  fontMono: string;
}

export type TokenReader = (name: string) => string;

function paint(read: TokenReader, name: string, alpha = 1): Paint {
  return { color: read(name).trim(), alpha };
}

export function buildWavePalette(read: TokenReader): WavePalette {
  return {
    background: paint(read, '--mn-surface-2'),
    ruler: paint(read, '--mn-surface'),
    rowAlt: paint(read, '--mn-ink', 0.03),
    grid: paint(read, '--mn-line'),
    separator: paint(read, '--mn-line'),
    text: paint(read, '--mn-ink'),
    textDim: paint(read, '--mn-muted'),
    high: paint(read, '--mn-success'),
    highFill: paint(read, '--mn-success', 0.1),
    low: paint(read, '--mn-success', 0.55),
    bus: paint(read, '--mn-info'),
    busFill: paint(read, '--mn-info', 0.1),
    busText: paint(read, '--mn-ink'),
    cursor: paint(read, '--mn-warning'),
    cursorBand: paint(read, '--mn-warning', 0.08),
    cursorText: paint(read, '--mn-on-status'),
    scrollThumb: paint(read, '--mn-line-strong'),
    fontSans: read('--mn-font-sans').trim() || 'sans-serif',
    fontMono: read('--mn-font-mono').trim() || 'monospace',
  };
}

let cached: WavePalette | null = null;

export function wavePalette(): WavePalette {
  if (cached) return cached;
  const style = getComputedStyle(document.documentElement);
  cached = buildWavePalette((name) => style.getPropertyValue(name));
  return cached;
}

export function onThemeChange(redraw: () => void): void {
  const invalidate = () => {
    cached = null;
    redraw();
  };
  document.documentElement.addEventListener('mn:theme', invalidate);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', invalidate);
}
