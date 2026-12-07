export interface PhdlFile {
  id: string;
  name: string;
  source: string;
  created: number;
  modified: number;
}

export interface FileIndex {
  files: PhdlFile[];
  activeId: string | null;
}

const INDEX_KEY = 'phdl.files.v1';
const LEGACY_SOURCE_KEY = 'phdl.source.v1';
const EXTENSION = '.phdl';

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeName(raw: string): string {
  const cleaned = raw.trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ');
  const base = cleaned.replace(/\.phdl$/i, '').replace(/\.txt$/i, '') || 'untitled';
  return base + EXTENSION;
}

export function uniqueName(index: FileIndex, desired: string, exceptId?: string): string {
  const name = normalizeName(desired);
  const taken = new Set(index.files.filter((file) => file.id !== exceptId).map((file) => file.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  const base = name.slice(0, -EXTENSION.length).replace(/-\d+$/, '');
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}${EXTENSION}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export function findFile(index: FileIndex, id: string | null): PhdlFile | undefined {
  return id === null ? undefined : index.files.find((file) => file.id === id);
}

export function addFile(index: FileIndex, name: string, source: string): { index: FileIndex; file: PhdlFile } {
  const now = Date.now();
  const file: PhdlFile = { id: newId(), name: uniqueName(index, name), source, created: now, modified: now };
  return { index: { files: [...index.files, file], activeId: file.id }, file };
}

export function updateFile(index: FileIndex, id: string, patch: Partial<Pick<PhdlFile, 'name' | 'source'>>): FileIndex {
  const files = index.files.map((file) => (file.id === id ? { ...file, ...patch, modified: Date.now() } : file));
  return { ...index, files };
}

export function removeFile(index: FileIndex, id: string): FileIndex {
  const files = index.files.filter((file) => file.id !== id);
  return { files, activeId: index.activeId === id ? null : index.activeId };
}

export function setActive(index: FileIndex, id: string | null): FileIndex {
  return { ...index, activeId: id };
}

export function byRecent(files: PhdlFile[]): PhdlFile[] {
  return [...files].sort((left, right) => right.modified - left.modified);
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function isFileIndex(value: unknown): value is FileIndex {
  return typeof value === 'object' && value !== null && Array.isArray((value as FileIndex).files);
}

export function loadIndex(starterSource: string): FileIndex {
  try {
    const parsed: unknown = JSON.parse(readStorage(INDEX_KEY) ?? 'null');
    if (isFileIndex(parsed)) return parsed;
  } catch {
    return migrate(starterSource);
  }
  return migrate(starterSource);
}

function migrate(starterSource: string): FileIndex {
  const legacy = readStorage(LEGACY_SOURCE_KEY);
  const empty: FileIndex = { files: [], activeId: null };
  const { index } = legacy !== null ? addFile(empty, 'design.phdl', legacy) : addFile(empty, 'starter.phdl', starterSource);
  saveIndex(index);
  return index;
}

export function saveIndex(index: FileIndex): boolean {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(index));
    return true;
  } catch {
    return false;
  }
}
