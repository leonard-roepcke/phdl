export type Lang = 'phdl' | 'hdl' | 'vhdl';
export type Kind = 'design' | 'test';
export type EditorTab = 'design' | 'test' | 'compare';
export type FileKey = 'phdl' | 'phdlTest' | 'hdl' | 'tst' | 'cmp' | 'vhdl' | 'vhdlTest' | 'layout';

export type ProjectFiles = Record<FileKey, string>;

export interface Project {
  id: string;
  name: string;
  lang: Lang;
  files: ProjectFiles;
  master: Record<Kind, Lang>;
  generated: Partial<Record<FileKey, string>>;
  created: number;
  modified: number;
}

export const LANGS: Lang[] = ['phdl', 'hdl', 'vhdl'];
export const LANG_LABEL: Record<Lang, string> = { phdl: 'phdl', hdl: 'HDL', vhdl: 'VHDL' };
export const LANG_CODE: Record<Lang, number> = { phdl: 0, hdl: 1, vhdl: 2 };
export const FILE_KEYS: FileKey[] = ['phdl', 'phdlTest', 'hdl', 'tst', 'cmp', 'vhdl', 'vhdlTest', 'layout'];

const KEYS_OF: Record<Kind, Record<Lang, FileKey[]>> = {
  design: { phdl: ['phdl'], hdl: ['hdl'], vhdl: ['vhdl'] },
  test: { phdl: ['phdlTest'], hdl: ['tst', 'cmp'], vhdl: ['vhdlTest'] },
};

const SUFFIX: Record<FileKey, string> = {
  phdl: '.phdl',
  phdlTest: '.test.phdl',
  hdl: '.hdl',
  tst: '.tst',
  cmp: '.cmp',
  vhdl: '.vhd',
  vhdlTest: '_tb.vhd',
  layout: '.layout.json',
};

export function emptyFiles(): ProjectFiles {
  return { phdl: '', phdlTest: '', hdl: '', tst: '', cmp: '', vhdl: '', vhdlTest: '', layout: '' };
}

export function keysOf(kind: Kind, lang: Lang): FileKey[] {
  return KEYS_OF[kind][lang];
}

export function kindOf(key: FileKey): Kind | null {
  if (key === 'layout') return null;
  return LANGS.some((lang) => keysOf('design', lang).includes(key)) ? 'design' : 'test';
}

export function langOf(key: FileKey): Lang | null {
  return LANGS.find((lang) => keysOf('design', lang).includes(key) || keysOf('test', lang).includes(key)) ?? null;
}

export function tabKey(lang: Lang, tab: EditorTab): FileKey {
  if (tab === 'compare') return 'cmp';
  return keysOf(tab, lang)[0];
}

export function tabsOf(lang: Lang): EditorTab[] {
  return lang === 'hdl' ? ['design', 'test', 'compare'] : ['design', 'test'];
}

export function tabOf(key: FileKey): EditorTab {
  if (key === 'cmp') return 'compare';
  return kindOf(key) === 'test' ? 'test' : 'design';
}

export function fileName(projectName: string, key: FileKey): string {
  return projectName + SUFFIX[key];
}

export function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16).padStart(8, '0')}:${text.length}`;
}

export function masterText(project: Project, kind: Kind): string {
  return keysOf(kind, project.master[kind]).map((key) => project.files[key]).join('\u0000');
}

export function isFresh(project: Project, kind: Kind, target: Lang): boolean {
  if (project.master[kind] === target) return true;
  const hash = hashText(masterText(project, kind));
  return keysOf(kind, target).every((key) => project.generated[key] === hash);
}

export function withEdit(project: Project, key: FileKey, text: string, now: number): Project {
  if (project.files[key] === text) return project;
  const files = { ...project.files, [key]: text };
  const kind = kindOf(key);
  const lang = langOf(key);
  if (kind === null || lang === null) return { ...project, files, modified: now };
  const generated = { ...project.generated };
  keysOf(kind, lang).forEach((owned) => delete generated[owned]);
  return { ...project, files, generated, master: { ...project.master, [kind]: lang }, modified: now };
}

export function withGenerated(project: Project, kind: Kind, target: Lang, texts: Partial<ProjectFiles>): Project {
  const hash = hashText(masterText(project, kind));
  const keys = keysOf(kind, target);
  const files = { ...project.files };
  const generated = { ...project.generated };
  keys.forEach((key) => {
    files[key] = texts[key] ?? '';
    generated[key] = hash;
  });
  return { ...project, files, generated };
}

export type SyncPlan =
  | { kind: 'ready' }
  | { kind: 'empty' }
  | { kind: 'translate'; from: Lang; texts: Partial<ProjectFiles> };

export function syncPlan(project: Project, kind: Kind, target: Lang): SyncPlan {
  if (isFresh(project, kind, target)) return { kind: 'ready' };
  const from = project.master[kind];
  const keys = keysOf(kind, from);
  if (keys.every((key) => project.files[key].trim() === '')) return { kind: 'empty' };
  return { kind: 'translate', from, texts: Object.fromEntries(keys.map((key) => [key, project.files[key]])) };
}

export function newProject(id: string, name: string, lang: Lang, files: Partial<ProjectFiles>, now: number): Project {
  const hasTests = keysOf('test', lang).some((key) => (files[key] ?? '') !== '');
  const testLang = hasTests ? lang : LANGS.find((candidate) => keysOf('test', candidate).some((key) => (files[key] ?? '') !== '')) ?? lang;
  return {
    id,
    name,
    lang,
    files: { ...emptyFiles(), ...files },
    master: { design: lang, test: testLang },
    generated: {},
    created: now,
    modified: now,
  };
}
