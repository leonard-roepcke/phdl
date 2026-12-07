const SOURCE_KEY = 'phdl.source.v1';
const LAYOUT_KEY = 'phdl.layout.v1';
const WELCOME_KEY = 'phdl.welcomed.v1';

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

export const loadSource = (): string | null => read(SOURCE_KEY);
export const saveSource = (source: string): void => write(SOURCE_KEY, source);

export const hasSeenWelcome = (): boolean => read(WELCOME_KEY) === '1';
export const markWelcomeSeen = (): void => write(WELCOME_KEY, '1');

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
