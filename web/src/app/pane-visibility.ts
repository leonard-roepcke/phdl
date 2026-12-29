export type PaneName = 'code' | 'schematic' | 'waveform';

export type PaneVisibility = Record<PaneName, boolean>;

export const PANE_NAMES: readonly PaneName[] = ['code', 'schematic', 'waveform'];

export const ALL_VISIBLE: PaneVisibility = { code: true, schematic: true, waveform: true };

export const START_PANES: PaneVisibility = { code: false, schematic: true, waveform: false };

function anyVisible(visibility: PaneVisibility): boolean {
  return PANE_NAMES.some((pane) => visibility[pane]);
}

export function withPane(visibility: PaneVisibility, pane: PaneName, visible: boolean): PaneVisibility {
  const next = { ...visibility, [pane]: visible };
  return anyVisible(next) ? next : visibility;
}

export function withPaneToggled(visibility: PaneVisibility, pane: PaneName): PaneVisibility {
  return withPane(visibility, pane, !visibility[pane]);
}

export function parseVisibility(raw: unknown): PaneVisibility {
  if (typeof raw !== 'object' || raw === null) return START_PANES;
  const record = raw as Record<string, unknown>;
  const parsed = Object.fromEntries(PANE_NAMES.map((pane) => [pane, record[pane] !== false])) as PaneVisibility;
  return anyVisible(parsed) ? parsed : START_PANES;
}
