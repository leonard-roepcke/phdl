import { ICONS } from '../ui/icons';
import type { MenuEntry } from '../ui/app-menu';
import { has, type Experience, type Feature } from './experience';
import type { PaneName } from './pane-visibility';

export interface MenuActions {
  path(): void;
  projects(): void;
  share(): void;
  togglePane(pane: PaneName): void;
  toggleTopbar(): void;
  fit(): void;
  add(): void;
  guide(): void;
  settings(): void;
}

export const paneEntryId = (pane: PaneName): string => `pane-${pane}`;

type GatedEntry = MenuEntry & { needs?: Feature };

function allEntries(actions: MenuActions): GatedEntry[][] {
  return [
    [
      { kind: 'action', id: 'path', needs: 'path', label: 'NAND to computer', markup: ICONS.spark, title: 'Build a computer from one gate, puzzle by puzzle', run: actions.path },
      { kind: 'action', id: 'projects', label: 'Projects', markup: ICONS.folder, title: 'New, open, import and download', keys: ['Ctrl', 'O'], run: actions.projects },
      { kind: 'action', id: 'share', label: 'Copy share link', markup: ICONS.share, run: actions.share },
    ],
    [
      { kind: 'toggle', id: paneEntryId('code'), needs: 'code', label: 'Code', markup: ICONS.code, keys: ['Alt', '1'], toggle: () => actions.togglePane('code') },
      { kind: 'toggle', id: paneEntryId('schematic'), needs: 'code', label: 'Schematic', markup: ICONS.chip, keys: ['Alt', '2'], toggle: () => actions.togglePane('schematic') },
      { kind: 'toggle', id: paneEntryId('waveform'), needs: 'waveform', label: 'Waveform', markup: ICONS.wave, keys: ['Alt', '3'], toggle: () => actions.togglePane('waveform') },
      { kind: 'toggle', id: 'topbar', needs: 'runControls', label: 'Run controls', markup: ICONS.play, title: 'Step, run and speed. While hidden, the simulation runs by itself', toggle: actions.toggleTopbar },
      { kind: 'action', id: 'add', label: 'Add parts', markup: ICONS.pencil, title: 'Or double-click an empty spot', keys: ['A'], run: actions.add },
      { kind: 'action', id: 'fit', label: 'Fit to view', markup: ICONS.fit, keys: ['F'], run: actions.fit },
    ],
    [
      { kind: 'action', id: 'guide', needs: 'guide', label: 'Language guide', markup: ICONS.book, title: 'Syntax reference and examples', keys: ['L'], run: actions.guide },
      { kind: 'action', id: 'settings', label: 'Settings', markup: ICONS.sliders, run: actions.settings },
    ],
  ];
}

export function menuSections(actions: MenuActions, experience: Experience): MenuEntry[][] {
  return allEntries(actions).map((section) => section.filter((entry) => !entry.needs || has(experience, entry.needs)));
}
