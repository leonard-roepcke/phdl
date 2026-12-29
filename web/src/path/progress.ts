import { LEVELS, levelOf } from './levels.ts';

export interface Progress {
  projectId: string | null;
  chip: string;
  solved: string[];
}

export const NO_PROGRESS: Progress = { projectId: null, chip: LEVELS[0].chip, solved: [] };

export function parseProgress(stored: unknown): Progress {
  const { projectId, chip, solved } = (stored ?? {}) as Partial<Record<keyof Progress, unknown>>;
  return {
    projectId: typeof projectId === 'string' ? projectId : null,
    chip: typeof chip === 'string' && levelOf(chip) ? chip : NO_PROGRESS.chip,
    solved: Array.isArray(solved) ? LEVELS.map((level) => level.chip).filter((known) => solved.includes(known)) : [],
  };
}

export function withSolved(progress: Progress, chip: string): Progress {
  return progress.solved.includes(chip) ? progress : { ...progress, solved: [...progress.solved, chip] };
}

export function nextChip(progress: Progress, chip: string): string | null {
  const at = LEVELS.findIndex((level) => level.chip === chip);
  const later = [...LEVELS.slice(at + 1), ...LEVELS.slice(0, at)];
  return later.find((level) => !progress.solved.includes(level.chip))?.chip ?? null;
}
