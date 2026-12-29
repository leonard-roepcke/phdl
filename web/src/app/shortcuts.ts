import { isTypingTarget } from '../util/dom';
import type { PaneName } from './pane-visibility';

export interface ShortcutActions {
  compile(): void;
  step(count: number): void;
  toggleRun(): void;
  reset(): void;
  fit(): void;
  add(): void;
  undo(): void;
  up(): void;
  learn(): void;
  help(): void;
  escape(): boolean;
  vim(): boolean;
  save(): void;
  open(): void;
  newFile(): void;
  rename(): void;
  cycleLanguage(): void;
  togglePane(pane: PaneName): void;
}

const PANE_KEYS: Record<string, PaneName> = { Digit1: 'code', Digit2: 'schematic', Digit3: 'waveform' };

function handleEscape(event: KeyboardEvent, actions: ShortcutActions): void {
  if (actions.escape()) {
    event.preventDefault();
    return;
  }
  if (!actions.vim() && event.target instanceof HTMLElement && event.target.closest('.cm-editor')) {
    event.target.blur();
  }
}

function fileKey(event: KeyboardEvent, actions: ShortcutActions): boolean {
  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (mod && !event.shiftKey && key === 's') actions.save();
  else if (mod && !event.shiftKey && key === 'o') actions.open();
  else if (event.altKey && !mod && event.code === 'KeyN') actions.newFile();
  else if (event.altKey && !mod && event.code === 'KeyL') actions.cycleLanguage();
  else if (event.altKey && !mod && !event.shiftKey && event.code in PANE_KEYS) actions.togglePane(PANE_KEYS[event.code]);
  else if (event.key === 'F2') actions.rename();
  else return false;
  return true;
}

function simulationKey(event: KeyboardEvent, actions: ShortcutActions): boolean {
  const key = event.key;
  if (key === ' ') actions.step(event.shiftKey ? 10 : 1);
  else if (key === 'r' || key === 'R') (event.shiftKey ? actions.reset : actions.toggleRun)();
  else if (key === 'f' || key === 'F') actions.fit();
  else if (key === 'a' || key === 'A') actions.add();
  else if (key === 'Backspace') actions.up();
  else if (key === 'l' || key === 'L') actions.learn();
  else if (key === '?') actions.help();
  else return false;
  return true;
}

export function bindShortcuts(actions: ShortcutActions): void {
  window.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      actions.compile();
      return;
    }
    if (fileKey(event, actions)) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Escape') {
      handleEscape(event, actions);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key === 'z' && !isTypingTarget(event.target)) {
      event.preventDefault();
      actions.undo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) return;
    if (simulationKey(event, actions)) event.preventDefault();
  });
}
