export interface KeyboardEvidence {
  touching: boolean;
  lastKeyAt: number | null;
}

export const KEYBOARD_MEMORY_MS = 120_000;

export function isPhysicalKey(event: { code: string; key: string }): boolean {
  return event.code !== '' && event.key !== 'Unidentified' && event.key !== 'Process';
}

export function wantsTouchKeys({ touching, lastKeyAt }: KeyboardEvidence, now: number): boolean {
  return touching && (lastKeyAt === null || now - lastKeyAt > KEYBOARD_MEMORY_MS);
}

let evidence: KeyboardEvidence = { touching: false, lastKeyAt: null };

export function watchKeyboardPresence(): void {
  window.addEventListener('pointerdown', (event) => {
    evidence = { ...evidence, touching: event.pointerType === 'touch' || event.pointerType === 'pen' };
  }, true);
  window.addEventListener('keydown', (event) => {
    if (event.isTrusted && isPhysicalKey(event)) evidence = { ...evidence, lastKeyAt: Date.now() };
  }, true);
}

export function touchKeysNeeded(): boolean {
  return wantsTouchKeys(evidence, Date.now());
}
