import type { PhdlFile } from './store';

export type EditorTab = 'design' | 'test';

export function isTestFile(name: string): boolean {
  return /\.test\.phdl$/i.test(name);
}

export function designNameOf(name: string): string {
  return name.replace(/\.test\.phdl$/i, '.phdl');
}

export function testNameOf(name: string): string {
  return designNameOf(name).replace(/\.phdl$/i, '.test.phdl');
}

export function fileNamed(files: PhdlFile[], name: string): PhdlFile | undefined {
  return files.find((file) => file.name.toLowerCase() === name.toLowerCase());
}

export function designFiles(files: PhdlFile[]): PhdlFile[] {
  return files.filter((file) => !isTestFile(file.name));
}
