import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashText, newProject, syncPlan, withEdit, withGenerated, type Lang, type ProjectFiles } from './project.ts';
import { switchLanguage, type Translated, type Translators } from './language-switch.ts';
import { migrateFiles } from './project-store.ts';
import { groupImports } from './import-groups.ts';
import { readLayout } from '../schematic/saved-layout.ts';
import { crc32, zipStore } from './zip.ts';

const PHDL = 'chip Main(a) -> out:\n    out = ~a\n';

function fakeTranslators(calls: string[], failing = false): Translators {
  return {
    async design(from: Lang, to: Lang, text: string): Promise<Translated> {
      calls.push(`design ${from}->${to}`);
      if (failing) return { ok: false, error: { line: 2, col: 1, msg: 'broken' } };
      const key = { phdl: 'phdl', hdl: 'hdl', vhdl: 'vhdl' }[to] as keyof ProjectFiles;
      return { ok: true, texts: { [key]: `${to}<${text}>` } };
    },
    tests(from: Lang, to: Lang, files: Partial<ProjectFiles>): Translated {
      calls.push(`tests ${from}->${to}`);
      return { ok: true, texts: { tst: `tst<${files.phdlTest ?? ''}>`, cmp: 'cmp' } };
    },
  };
}

test('the hash changes with the text', () => {
  assert.equal(hashText('abc'), hashText('abc'));
  assert.notEqual(hashText('abc'), hashText('abd'));
});

test('switching and back without edits restores the original text exactly', async () => {
  const calls: string[] = [];
  const start = newProject('p', 'Main', 'phdl', { phdl: PHDL, phdlTest: 'test Main:\n' }, 0);
  const hdl = await switchLanguage(start, 'hdl', fakeTranslators(calls));
  assert.ok(hdl.ok);
  assert.equal(hdl.project.files.hdl, `hdl<${PHDL}>`);
  assert.equal(hdl.project.files.tst, 'tst<test Main:\n>');
  const back = await switchLanguage(hdl.project, 'phdl', fakeTranslators(calls));
  assert.ok(back.ok);
  assert.equal(back.project.files.phdl, PHDL);
  const again = await switchLanguage(back.project, 'hdl', fakeTranslators(calls));
  assert.ok(again.ok);
  assert.deepEqual(calls, ['design phdl->hdl', 'tests phdl->hdl']);
});

test('an edit makes the edited language the master and stale targets are translated again', async () => {
  const calls: string[] = [];
  const start = newProject('p', 'Main', 'phdl', { phdl: PHDL }, 0);
  const hdl = await switchLanguage(start, 'hdl', fakeTranslators(calls));
  assert.ok(hdl.ok);
  const edited = withEdit(hdl.project, 'hdl', 'CHIP Main {}', 1);
  assert.equal(edited.master.design, 'hdl');
  assert.deepEqual(syncPlan(edited, 'design', 'phdl'), { kind: 'translate', from: 'hdl', texts: { hdl: 'CHIP Main {}' } });
  assert.deepEqual(syncPlan(edited, 'design', 'hdl'), { kind: 'ready' });
  assert.deepEqual(syncPlan(edited, 'test', 'vhdl'), { kind: 'empty' });
  assert.equal(withEdit(edited, 'hdl', 'CHIP Main {}', 2), edited);
});

test('generated files stay fresh only for the master text they came from', () => {
  const start = newProject('p', 'Main', 'phdl', { phdl: PHDL }, 0);
  const generated = withGenerated(start, 'design', 'vhdl', { vhdl: 'entity' });
  assert.deepEqual(syncPlan(generated, 'design', 'vhdl'), { kind: 'ready' });
  const changed = withEdit(generated, 'phdl', `${PHDL}\n`, 1);
  assert.equal(syncPlan(changed, 'design', 'vhdl').kind, 'translate');
  assert.equal(syncPlan(newProject('q', 'E', 'phdl', {}, 0), 'test', 'hdl').kind, 'empty');
});

test('a failed translation keeps the language and names the file', async () => {
  const start = newProject('p', 'Main', 'phdl', { phdl: PHDL }, 0);
  const result = await switchLanguage(start, 'vhdl', fakeTranslators([], true));
  assert.deepEqual(result, { ok: false, error: { line: 2, col: 1, msg: 'broken' }, file: 'Main.phdl' });
});

test('old files become projects and #@layout lines move to the layout file', () => {
  let counter = 0;
  const files = [
    { id: 'a', name: 'adder.phdl', source: `${PHDL}\n#@layout Main {"in:a":[10,20]}\n`, created: 1, modified: 5 },
    { id: 'b', name: 'adder.test.phdl', source: 'test Main:\n', created: 2, modified: 9 },
    { id: 'c', name: 'cpu.phdl', source: PHDL, created: 3, modified: 3 },
    { id: 'd', name: 'lonely.test.phdl', source: 'test X:\n', created: 4, modified: 4 },
  ];
  const index = migrateFiles(files, 'b', () => `id${++counter}`);
  assert.deepEqual(index.projects.map((project) => project.name), ['adder', 'cpu', 'lonely']);
  const adder = index.projects[0];
  assert.equal(index.activeId, adder.id);
  assert.equal(adder.files.phdl, PHDL);
  assert.equal(adder.files.phdlTest, 'test Main:\n');
  assert.equal(adder.modified, 9);
  assert.deepEqual(readLayout(adder.files.layout, 'Main'), new Map([['in:a', { x: 10, y: 20 }]]));
  assert.equal(index.projects[2].files.phdl, '');
  assert.equal(index.projects[2].master.test, 'phdl');
});

test('imported files are grouped into projects by name and language', () => {
  const groups = groupImports([
    { name: 'And.hdl', source: 'CHIP And {}' },
    { name: 'And.tst', source: 'load And.hdl;' },
    { name: 'And.cmp', source: '| a |' },
    { name: 'Alu_tb.vhd', source: 'tb' },
    { name: 'Alu.vhd', source: 'entity' },
    { name: 'notes.md', source: '' },
  ]);
  assert.deepEqual(groups, [
    { name: 'And', lang: 'hdl', files: { hdl: 'CHIP And {}', tst: 'load And.hdl;', cmp: '| a |' } },
    { name: 'Alu', lang: 'vhdl', files: { vhdlTest: 'tb', vhdl: 'entity' } },
  ]);
});

test('the zip writer stores files with correct checksums', () => {
  assert.equal(crc32(new TextEncoder().encode('hello')), 0x3610a686);
  const zip = zipStore([{ name: 'a/a.txt', text: 'hello' }], new Date(2026, 0, 2));
  const view = new DataView(zip.buffer);
  assert.equal(view.getUint32(0, true), 0x04034b50);
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50);
  assert.equal(view.getUint16(zip.length - 12, true), 1);
});
