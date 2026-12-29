import { parseWireValues, type WireValues } from '../schematic/wire-values';
import { parseVisibility, type PaneVisibility } from './pane-visibility';

const LAYOUT_KEY = 'phdl.layout.v1';
const WELCOME_KEY = 'phdl.welcomed.v1';
const VIM_KEY = 'phdl.vim.v1';
const VISUAL_KEY = 'phdl.visual.v2';
const PANES_KEY = 'phdl.panes.v2';
const TOPBAR_KEY = 'phdl.topbar.v1';
const STATUSBAR_KEY = 'phdl.statusbar.v1';
const LARGE_TERMINALS_KEY = 'phdl.largeterminals.v1';
const WIRE_VALUES_KEY = 'phdl.wirevalues.v1';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    return;
  }
}

export const hasSeenWelcome = (): boolean => read(WELCOME_KEY) === '1';
export const markWelcomeSeen = (): void => write(WELCOME_KEY, '1');
export const loadVim = (): boolean => read(VIM_KEY) === '1';
export const saveVim = (enabled: boolean): void => write(VIM_KEY, enabled ? '1' : '0');
export const loadVisual = (): boolean => read(VISUAL_KEY) !== '0';
export const saveVisual = (enabled: boolean): void => write(VISUAL_KEY, enabled ? '1' : '0');

export const loadTopbar = (): boolean => read(TOPBAR_KEY) === '1';
export const saveTopbar = (visible: boolean): void => write(TOPBAR_KEY, visible ? '1' : '0');
export const loadStatusbar = (): boolean => read(STATUSBAR_KEY) === '1';
export const saveStatusbar = (visible: boolean): void => write(STATUSBAR_KEY, visible ? '1' : '0');

export const loadLargeTerminals = (): boolean => read(LARGE_TERMINALS_KEY) === '1';
export const saveLargeTerminals = (enabled: boolean): void => write(LARGE_TERMINALS_KEY, enabled ? '1' : '0');

export function loadWireValues(): WireValues {
  try {
    return parseWireValues(JSON.parse(read(WIRE_VALUES_KEY) ?? 'null'));
  } catch {
    return parseWireValues(null);
  }
}

export const saveWireValues = (values: WireValues): void => write(WIRE_VALUES_KEY, JSON.stringify(values));

export function loadPanes(): PaneVisibility {
  try {
    return parseVisibility(JSON.parse(read(PANES_KEY) ?? 'null'));
  } catch {
    return parseVisibility(null);
  }
}

export function savePanes(visibility: PaneVisibility): void {
  write(PANES_KEY, JSON.stringify(visibility));
}

export function loadLayout(): Record<string, number> {
  try {
    return JSON.parse(read(LAYOUT_KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

export function saveLayout(layout: Record<string, number>): void {
  write(LAYOUT_KEY, JSON.stringify(layout));
}
