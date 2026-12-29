import { ICONS } from '../ui/icons';
import type { MenuSection } from '../ui/app-menu';
import type { PaneName } from './pane-visibility';

const GITHUB_URL = 'https://github.com/leonard-roepcke/phdl';

export interface MenuActions {
  togglePane(pane: PaneName): void;
  toggleTopbar(): void;
  toggleStatusbar(): void;
  toggleLargeTerminals(): void;
  fit(): void;
  resetPositions(): void;
  setWireValueMode(mode: string): void;
  setWireValueLimit(limit: number): void;
  benchmark(): void;
  toggleVim(): void;
  toggleVisual(): void;
  share(): void;
  learn(): void;
  help(): void;
}

export const paneEntryId = (pane: PaneName): string => `pane-${pane}`;

function viewSection(actions: MenuActions): MenuSection {
  return {
    title: 'View',
    entries: [
      { kind: 'toggle', id: paneEntryId('code'), label: 'Code', markup: ICONS.code, keys: ['Alt', '1'], toggle: () => actions.togglePane('code') },
      { kind: 'toggle', id: paneEntryId('schematic'), label: 'Schematic', markup: ICONS.chip, keys: ['Alt', '2'], toggle: () => actions.togglePane('schematic') },
      { kind: 'toggle', id: paneEntryId('waveform'), label: 'Waveform', markup: ICONS.wave, keys: ['Alt', '3'], toggle: () => actions.togglePane('waveform') },
      { kind: 'toggle', id: 'topbar', label: 'Top bar & manual run', markup: ICONS.play, title: 'Projects, saving, light / dark and the run controls. While it is hidden, the simulation runs by itself at full speed', toggle: actions.toggleTopbar },
      { kind: 'toggle', id: 'statusbar', label: 'Gate count bar', markup: ICONS.gauge, title: 'Gates, registers and depth of the design', toggle: actions.toggleStatusbar },
      { kind: 'toggle', id: 'large-terminals', label: 'Large inputs & outputs', markup: ICONS.io, toggle: actions.toggleLargeTerminals },
      {
        kind: 'choice',
        id: 'wire-values',
        label: 'Wire values',
        markup: ICONS.bolt,
        title: 'Colors, moving dots and numbers that show what each wire carries. Hiding them makes large chips much faster',
        options: [{ value: 'auto', label: 'Auto' }, { value: 'on', label: 'Always on' }, { value: 'off', label: 'Always off' }],
        choose: actions.setWireValueMode,
        limit: { before: 'Hide above', after: 'wires', option: 'auto', change: actions.setWireValueLimit },
      },
      { kind: 'action', id: 'fit', label: 'Fit to view', markup: ICONS.fit, title: 'Show the whole schematic', keys: ['F'], run: actions.fit },
      { kind: 'action', id: 'reset-positions', label: 'Reset block positions', markup: ICONS.reset, title: 'Undo all moved blocks of this chip', run: actions.resetPositions },
    ],
  };
}

function simulationSection(actions: MenuActions): MenuSection {
  return {
    title: 'Simulation',
    entries: [
      { kind: 'action', id: 'benchmark', label: 'Benchmark', markup: ICONS.bolt, title: 'Measure raw simulation speed', run: actions.benchmark },
    ],
  };
}

function editorSection(actions: MenuActions): MenuSection {
  return {
    title: 'Editor',
    entries: [
      { kind: 'toggle', id: 'vim', label: 'Vim keys', markup: ICONS.keyboard, title: 'Esc normal, i insert, v visual · :w save · H/L switch design/test · Ctrl+H/J/K/L move between panes', toggle: actions.toggleVim },
      { kind: 'toggle', id: 'visual', label: 'Visual editing', markup: ICONS.pencil, title: 'Add inputs, outputs, gates and chips in the schematic and wire them up; the code updates as you go', toggle: actions.toggleVisual },
      { kind: 'action', id: 'share', label: 'Share', markup: ICONS.share, title: 'Copy a share link', run: actions.share },
    ],
  };
}

function helpSection(actions: MenuActions): MenuSection {
  return {
    title: 'Help',
    entries: [
      { kind: 'action', id: 'learn', label: 'Learn', markup: ICONS.book, title: 'Language reference', keys: ['L'], run: actions.learn },
      { kind: 'action', id: 'help', label: 'Keyboard shortcuts', markup: ICONS.keyboard, keys: ['?'], run: actions.help },
      { kind: 'link', id: 'github', label: 'phdl on GitHub', markup: ICONS.github, href: GITHUB_URL },
    ],
  };
}

export function menuSections(actions: MenuActions): MenuSection[] {
  return [viewSection(actions), simulationSection(actions), editorSection(actions), helpSection(actions)];
}
