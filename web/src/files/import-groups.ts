import { extractLegacyLayout } from '../schematic/saved-layout.ts';
import { LANGS, keysOf, langOf, type FileKey, type Lang, type ProjectFiles } from './project.ts';
import { projectNameOf } from './project-store.ts';

export interface ImportedFile {
  name: string;
  source: string;
}

export interface ImportGroup {
  name: string;
  lang: Lang;
  files: Partial<ProjectFiles>;
}

const RULES: [RegExp, FileKey][] = [
  [/\.test\.phdl$/i, 'phdlTest'],
  [/_tb\.vhdl?$/i, 'vhdlTest'],
  [/\.(phdl|txt)$/i, 'phdl'],
  [/\.hdl$/i, 'hdl'],
  [/\.tst$/i, 'tst'],
  [/\.cmp$/i, 'cmp'],
  [/\.vhdl?$/i, 'vhdl'],
];

export function classifyImport(name: string): { project: string; key: FileKey } | null {
  const rule = RULES.find(([pattern]) => pattern.test(name));
  return rule ? { project: projectNameOf(name), key: rule[1] } : null;
}

function languageOf(files: Partial<ProjectFiles>): Lang {
  const filled = (keys: FileKey[]) => keys.some((key) => files[key] !== undefined);
  return LANGS.find((lang) => filled(keysOf('design', lang))) ?? LANGS.find((lang) => filled(keysOf('test', lang))) ?? 'phdl';
}

function withLayout(files: Partial<ProjectFiles>): Partial<ProjectFiles> {
  if (files.phdl === undefined) return files;
  const extracted = extractLegacyLayout(files.phdl);
  return extracted.layout ? { ...files, phdl: extracted.source, layout: extracted.layout } : files;
}

export function groupImports(imported: ImportedFile[]): ImportGroup[] {
  const groups = new Map<string, { name: string; files: Partial<ProjectFiles> }>();
  for (const file of imported) {
    const kind = classifyImport(file.name);
    if (!kind || langOf(kind.key) === null) continue;
    const id = kind.project.toLowerCase();
    const group = groups.get(id) ?? { name: kind.project, files: {} };
    group.files[kind.key] = file.source;
    groups.set(id, group);
  }
  return [...groups.values()].map((group) => ({ name: group.name, lang: languageOf(group.files), files: withLayout(group.files) }));
}
