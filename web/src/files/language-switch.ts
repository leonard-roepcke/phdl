import type { SourceMessage } from '../engine/types.ts';
import { fileName, keysOf, syncPlan, withGenerated, type FileKey, type Kind, type Lang, type Project, type ProjectFiles } from './project.ts';

export type Translated = { ok: true; texts: Partial<ProjectFiles> } | { ok: false; error: SourceMessage; file?: FileKey };

export interface Translators {
  design(from: Lang, to: Lang, text: string): Promise<Translated>;
  tests(from: Lang, to: Lang, files: Partial<ProjectFiles>): Translated;
}

export type SwitchResult = { ok: true; project: Project } | { ok: false; error: SourceMessage; file: string };

function translate(kind: Kind, from: Lang, to: Lang, texts: Partial<ProjectFiles>, translators: Translators): Promise<Translated> | Translated {
  if (kind === 'test') return translators.tests(from, to, texts);
  return translators.design(from, to, texts[keysOf('design', from)[0]] ?? '');
}

export async function syncKind(project: Project, kind: Kind, target: Lang, translators: Translators): Promise<SwitchResult> {
  const plan = syncPlan(project, kind, target);
  if (plan.kind === 'ready') return { ok: true, project };
  if (plan.kind === 'empty') return { ok: true, project: withGenerated(project, kind, target, {}) };
  const result = await translate(kind, plan.from, target, plan.texts, translators);
  if (!result.ok) return { ok: false, error: result.error, file: fileName(project.name, result.file ?? keysOf(kind, plan.from)[0]) };
  return { ok: true, project: withGenerated(project, kind, target, result.texts) };
}

export async function switchLanguage(project: Project, target: Lang, translators: Translators): Promise<SwitchResult> {
  const design = await syncKind(project, 'design', target, translators);
  if (!design.ok) return design;
  const tests = await syncKind(design.project, 'test', target, translators);
  if (!tests.ok) return tests;
  return { ok: true, project: { ...tests.project, lang: target } };
}
