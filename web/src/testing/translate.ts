import type { SourceMessage } from '../engine/types.ts';
import type { FileKey, Lang, ProjectFiles } from '../files/project.ts';
import { parseTests, type TestSuite } from './parse.ts';
import { emitPhdlTests } from './phdl-emit.ts';
import type { PortTable } from './ports.ts';
import { emitHdlTests } from './tst-emit.ts';
import { parseHdlTests } from './tst-parse.ts';
import { emitVhdlTests } from './vhdl-tb-emit.ts';
import { parseVhdlTests } from './vhdl-tb-parse.ts';

export type TranslatedTests = { ok: true; texts: Partial<ProjectFiles> } | { ok: false; error: SourceMessage; file: FileKey };

export function parseSuite(lang: Lang, files: Partial<ProjectFiles>): TestSuite {
  if (lang === 'hdl') return parseHdlTests(files.tst ?? '', files.cmp ?? '');
  if (lang === 'vhdl') return parseVhdlTests(files.vhdlTest ?? '');
  return parseTests(files.phdlTest ?? '');
}

export function emitSuite(lang: Lang, suite: TestSuite, ports: PortTable): Partial<ProjectFiles> {
  if (lang === 'hdl') return emitHdlTests(suite, ports);
  if (lang === 'vhdl') return { vhdlTest: emitVhdlTests(suite, ports) };
  return { phdlTest: emitPhdlTests(suite, ports) };
}

export function suiteProblem(lang: Lang, suite: TestSuite): { error: SourceMessage; file: FileKey } | null {
  const first = suite.errors[0];
  if (first) return { error: first, file: lang === 'hdl' ? 'tst' : lang === 'vhdl' ? 'vhdlTest' : 'phdlTest' };
  const compare = suite.compareErrors?.[0];
  return compare ? { error: compare, file: 'cmp' } : null;
}

export function translateTests(from: Lang, to: Lang, files: Partial<ProjectFiles>, ports: PortTable): TranslatedTests {
  const suite = parseSuite(from, files);
  const problem = suiteProblem(from, suite);
  if (problem) return { ok: false, ...problem };
  return { ok: true, texts: emitSuite(to, suite, ports) };
}
