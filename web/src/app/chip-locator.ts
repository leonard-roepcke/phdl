import type { ChipInfo } from '../engine/types.ts';
import type { Lang } from '../files/project.ts';

const TOP_DIRECTIVE = /^\s*#\s*top:\s*(\w+)/m;

const CHIP_HEADER: Record<Lang, RegExp> = {
  phdl: /^\s*chip\s+(\w+)/gm,
  hdl: /^\s*CHIP\s+(\w+)\s*\{?/gm,
  vhdl: /^\s*entity\s+(\\[^\\]+\\|[A-Za-z]\w*)\s+is\b/gim,
};

function withoutComments(source: string, lang: Lang): string {
  if (lang === 'hdl') return source.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' ')).replace(/\/\/.*$/gm, '');
  if (lang === 'vhdl') return source.replace(/--.*$/gm, '');
  return source;
}

function plain(name: string): string {
  return name.startsWith('\\') ? name.slice(1, -1) : name;
}

export function chipHeaders(source: string, lang: Lang): { name: string; line: number }[] {
  const text = withoutComments(source, lang);
  return [...text.matchAll(CHIP_HEADER[lang])].map((match) => ({ name: plain(match[1]), line: text.slice(0, match.index).split('\n').length }));
}

export function defaultChip(source: string, lang: Lang): string | null {
  const directive = lang === 'phdl' ? TOP_DIRECTIVE.exec(source) : null;
  if (directive) return directive[1];
  return chipHeaders(source, lang)[0]?.name ?? null;
}

export function definesChip(source: string, chipName: string, lang: Lang): boolean {
  const same = (name: string) => (lang === 'vhdl' ? name.toLowerCase() === chipName.toLowerCase() : name === chipName);
  return chipHeaders(source, lang).some((header) => same(header.name));
}

export function runsAlone(chip: Pick<ChipInfo, 'params'>): boolean {
  return chip.params.every((param) => typeof param === 'object' && typeof param.default === 'number');
}
