import { parseWireValues, type WireValues } from '../schematic/wire-values';
import { parseProgress, type Progress } from '../path/progress';
import { parseExperience, type Experience } from './experience';
import { parseVisibility, type PaneVisibility } from './pane-visibility';

const LAYOUT_KEY = 'phdl.layout.v1';
const EXPERIENCE_KEY = 'phdl.experience.v1';
const PATH_KEY = 'phdl.path.v1';
const VIM_KEY = 'phdl.vim.v1';
const VISUAL_KEY = 'phdl.visual.v2';
const PANES_KEY = 'phdl.panes.v3';
const TOPBAR_KEY = 'phdl.topbar.v2';
const STATUSBAR_KEY = 'phdl.statusbar.v2';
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

export const loadExperience = (): Experience | null => parseExperience(read(EXPERIENCE_KEY));
export const saveExperience = (level: Experience): void => write(EXPERIENCE_KEY, level);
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

function readJson(key: string): unknown {
  try {
    return JSON.parse(read(key) ?? 'null');
  } catch {
    return null;
  }
}

export const loadProgress = (): Progress => parseProgress(readJson(PATH_KEY));
export const saveProgress = (progress: Progress): void => write(PATH_KEY, JSON.stringify(progress));
export const loadWireValues = (): WireValues => parseWireValues(readJson(WIRE_VALUES_KEY));
export const saveWireValues = (values: WireValues): void => write(WIRE_VALUES_KEY, JSON.stringify(values));

export const loadPanes = (): PaneVisibility => parseVisibility(readJson(PANES_KEY));

export function savePanes(visibility: PaneVisibility): void {
  write(PANES_KEY, JSON.stringify(visibility));
}

export const loadLayout = (): Record<string, number> => (readJson(LAYOUT_KEY) ?? {}) as Record<string, number>;

export function saveLayout(layout: Record<string, number>): void {
  write(LAYOUT_KEY, JSON.stringify(layout));
}
