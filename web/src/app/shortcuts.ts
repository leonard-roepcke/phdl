import { isTypingTarget } from '../util/dom';

export interface ShortcutActions {
  compile(): void;
  step(count: number): void;
  toggleRun(): void;
  reset(): void;
  fit(): void;
  up(): void;
  learn(): void;
  help(): void;
  escape(): boolean;
}

function handleEscape(event: KeyboardEvent, actions: ShortcutActions): void {
  if (actions.escape()) {
    event.preventDefault();
    return;
  }
  if (event.target instanceof HTMLElement && event.target.closest('.cm-editor')) {
    event.target.blur();
  }
}

function simulationKey(event: KeyboardEvent, actions: ShortcutActions): boolean {
  const key = event.key;
  if (key === ' ') actions.step(event.shiftKey ? 10 : 1);
  else if (key === 'r' || key === 'R') (event.shiftKey ? actions.reset : actions.toggleRun)();
  else if (key === 'f' || key === 'F') actions.fit();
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
    if (event.key === 'Escape') {
      handleEscape(event, actions);
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) return;
    if (simulationKey(event, actions)) event.preventDefault();
  });
}
