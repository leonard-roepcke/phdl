import { newProject, type Project } from './project.ts';
import { extractLegacyLayout } from '../schematic/saved-layout.ts';

export interface ProjectIndex {
  projects: Project[];
  activeId: string | null;
}

export interface LegacyFile {
  id: string;
  name: string;
  source: string;
  created: number;
  modified: number;
}

const INDEX_KEY = 'phdl.projects.v1';
const LEGACY_FILES_KEY = 'phdl.files.v1';
const LEGACY_SOURCE_KEY = 'phdl.source.v1';
const KNOWN_EXTENSION = /(\.test\.phdl|_tb\.vhdl?|\.phdl|\.hdl|\.tst|\.cmp|\.vhdl?|\.txt)$/i;

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function projectNameOf(raw: string): string {
  const cleaned = raw.trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ');
  return cleaned.replace(KNOWN_EXTENSION, '') || 'untitled';
}

export function uniqueProjectName(projects: Project[], desired: string, exceptId?: string): string {
  const name = projectNameOf(desired);
  const taken = new Set(projects.filter((project) => project.id !== exceptId).map((project) => project.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  const base = name.replace(/-\d+$/, '');
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export function addProject(index: ProjectIndex, project: Project): { index: ProjectIndex; project: Project } {
  const added = { ...project, name: uniqueProjectName(index.projects, project.name) };
  return { index: { projects: [...index.projects, added], activeId: added.id }, project: added };
}

export function putProject(index: ProjectIndex, project: Project): ProjectIndex {
  return { ...index, projects: index.projects.map((candidate) => (candidate.id === project.id ? project : candidate)) };
}

export function removeProject(index: ProjectIndex, id: string): ProjectIndex {
  return { projects: index.projects.filter((project) => project.id !== id), activeId: index.activeId === id ? null : index.activeId };
}

export function byRecent(projects: Project[]): Project[] {
  return [...projects].sort((left, right) => right.modified - left.modified);
}

function isTestName(name: string): boolean {
  return /\.test\.phdl$/i.test(name);
}

function legacyProject(design: LegacyFile | undefined, test: LegacyFile | undefined, makeId: () => string): Project {
  const anchor = design ?? test;
  const extracted = extractLegacyLayout(design?.source ?? '');
  const project = newProject(makeId(), projectNameOf(anchor?.name ?? 'untitled'), 'phdl', { phdl: extracted.source, phdlTest: test?.source ?? '', layout: extracted.layout }, anchor?.created ?? 0);
  const modified = Math.max(design?.modified ?? 0, test?.modified ?? 0);
  return { ...project, created: Math.min(design?.created ?? Infinity, test?.created ?? Infinity), modified };
}

export function migrateFiles(files: LegacyFile[], activeId: string | null, makeId: () => string): ProjectIndex {
  const byName = new Map(files.map((file) => [file.name.toLowerCase(), file]));
  const designs = files.filter((file) => !isTestName(file.name));
  const pairedTests = new Set<LegacyFile>();
  let index: ProjectIndex = { projects: [], activeId: null };
  const take = (design: LegacyFile | undefined, test: LegacyFile | undefined) => {
    const added = addProject(index, legacyProject(design, test, makeId));
    const wasActive = [design?.id, test?.id].includes(activeId ?? undefined);
    index = { projects: added.index.projects, activeId: wasActive ? added.project.id : index.activeId };
  };
  designs.forEach((design) => {
    const test = byName.get(design.name.toLowerCase().replace(/\.phdl$/, '.test.phdl'));
    if (test) pairedTests.add(test);
    take(design, test);
  });
  files.filter((file) => isTestName(file.name) && !pairedTests.has(file)).forEach((test) => take(undefined, test));
  return index;
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function parseJson(text: string | null): unknown {
  try {
    return JSON.parse(text ?? 'null');
  } catch {
    return null;
  }
}

function isIndex(value: unknown): value is ProjectIndex {
  return typeof value === 'object' && value !== null && Array.isArray((value as ProjectIndex).projects);
}

function isLegacy(value: unknown): value is { files: LegacyFile[]; activeId: string | null } {
  return typeof value === 'object' && value !== null && Array.isArray((value as { files: unknown }).files);
}

export function loadProjects(starter: () => Project): ProjectIndex {
  const stored = parseJson(readStorage(INDEX_KEY));
  if (isIndex(stored)) return stored;
  const legacy = parseJson(readStorage(LEGACY_FILES_KEY));
  const legacySource = readStorage(LEGACY_SOURCE_KEY);
  const now = Date.now();
  const legacyFiles = isLegacy(legacy) ? legacy.files : legacySource !== null ? [{ id: 'legacy', name: 'design.phdl', source: legacySource, created: now, modified: now }] : [];
  const migrated = migrateFiles(legacyFiles, isLegacy(legacy) ? legacy.activeId : 'legacy', newId);
  const index = migrated.projects.length > 0 ? migrated : addProject(migrated, starter()).index;
  saveProjects(index);
  return index;
}

export function saveProjects(index: ProjectIndex): boolean {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(index));
    return true;
  } catch {
    return false;
  }
}
