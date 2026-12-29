import type { PaneVisibility } from './pane-visibility.ts';

export type Experience = 'beginner' | 'normal' | 'pro';

export type Feature = 'path' | 'code' | 'waveform' | 'runControls' | 'statusbar' | 'guide' | 'wireValues' | 'visualToggle' | 'widths' | 'vim' | 'benchmark';

export interface Workspace {
  panes: PaneVisibility;
  bars: { topbar: boolean; statusbar: boolean };
}

const NORMAL: Feature[] = ['path', 'code', 'waveform', 'runControls', 'guide', 'wireValues', 'visualToggle', 'widths'];

const FEATURES: Record<Experience, readonly Feature[]> = {
  beginner: ['path'],
  normal: NORMAL,
  pro: [...NORMAL.filter((feature) => feature !== 'path'), 'statusbar', 'vim', 'benchmark'],
};

const START: Record<Experience, Workspace> = {
  beginner: { panes: { code: false, schematic: true, waveform: false }, bars: { topbar: false, statusbar: false } },
  normal: { panes: { code: false, schematic: true, waveform: false }, bars: { topbar: false, statusbar: false } },
  pro: { panes: { code: true, schematic: true, waveform: true }, bars: { topbar: true, statusbar: true } },
};

export function parseExperience(raw: string | null): Experience | null {
  return raw !== null && raw in FEATURES ? (raw as Experience) : null;
}

export function has(experience: Experience, feature: Feature): boolean {
  return FEATURES[experience].includes(feature);
}

export function startWorkspace(experience: Experience): Workspace {
  return START[experience];
}

export function allowedWorkspace(experience: Experience, { panes, bars }: Workspace): Workspace {
  const code = panes.code && has(experience, 'code');
  const waveform = panes.waveform && has(experience, 'waveform');
  return {
    panes: { code, waveform, schematic: panes.schematic || (!code && !waveform) },
    bars: { topbar: bars.topbar && has(experience, 'runControls'), statusbar: bars.statusbar && has(experience, 'statusbar') },
  };
}
