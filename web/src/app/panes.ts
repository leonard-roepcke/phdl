export interface Pane {
  root: HTMLElement;
  focus(): void;
}

const NEXT: Record<string, number> = { j: 1, k: -1 };

function mark(pane: Pane): void {
  pane.root.classList.add('pane-focus');
  const clear = (event: FocusEvent) => {
    if (pane.root.contains(event.relatedTarget as Node | null)) return;
    pane.root.classList.remove('pane-focus');
    pane.root.removeEventListener('focusout', clear);
  };
  pane.root.addEventListener('focusout', clear);
}

function target(panes: Pane[], key: string, vim: boolean): Pane | null {
  const current = panes.findIndex((pane) => pane.root.contains(document.activeElement));
  if (key in NEXT) return panes[(Math.max(0, current) + NEXT[key] + panes.length) % panes.length];
  if (!vim) return null;
  if (key === 'h') return panes[0];
  if (key === 'l') return panes[current <= 0 ? Math.min(1, panes.length - 1) : current];
  return null;
}

export function bindPaneNavigation(panes: Pane[], vimEnabled: () => boolean): void {
  window.addEventListener('keydown', (event) => {
    if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const visible = panes.filter((candidate) => candidate.root.getClientRects().length > 0);
    const pane = visible.length > 0 ? target(visible, event.key.toLowerCase(), vimEnabled()) : null;
    if (!pane) return;
    event.preventDefault();
    event.stopPropagation();
    pane.focus();
    mark(pane);
  }, true);
}
