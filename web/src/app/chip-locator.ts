import type { CompileResult, SourceMessage } from '../engine/types';

const TOP_DIRECTIVE = /^\s*#\s*top:\s*(\w+)/m;
const CHIP_HEADER = /^\s*chip\s+(\w+)/gm;

export function naturalTop(source: string): string | null {
  const directive = TOP_DIRECTIVE.exec(source);
  if (directive) return directive[1];
  const headers = [...source.matchAll(CHIP_HEADER)];
  return headers.at(-1)?.[1] ?? null;
}

export function definesChip(source: string, chipName: string): boolean {
  return [...source.matchAll(CHIP_HEADER)].some((header) => header[1] === chipName);
}

export function withTopDirective(source: string, chipName: string): string {
  return `# top: ${chipName}\n${source}`;
}

function unshift(message: SourceMessage): SourceMessage {
  return { ...message, line: Math.max(1, message.line - 1) };
}

export function withoutTopDirective(result: CompileResult): CompileResult {
  if (!result.ok) return { ...result, errors: result.errors.map(unshift), warnings: result.warnings?.map(unshift) };
  return {
    ...result,
    warnings: result.warnings.map(unshift),
    chips: result.chips.map((chip) => (chip.line === undefined ? chip : { ...chip, line: chip.line - 1 })),
  };
}
