import { STARTER_SOURCE } from './starter';

export interface Example {
  id: string;
  title: string;
  description: string;
  source: string;
}

const files = import.meta.glob('../../../examples/*.phdl', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

function commentLines(source: string): string[] {
  const lines: string[] = [];
  for (const line of source.split('\n')) {
    if (!line.trim().startsWith('#')) break;
    lines.push(line.replace(/^\s*#\s?/, '').trim());
  }
  return lines;
}

function titleOf(path: string, comments: string[]): string {
  const heading = comments[0]?.replace(/^\d+\s*[·:-]\s*/, '');
  if (heading) return heading;
  const base = path.split('/').pop()?.replace(/\.phdl$/, '') ?? path;
  return base.replace(/^\d+[-_]/, '').replace(/[-_]+/g, ' ');
}

function descriptionOf(comments: string[]): string {
  const text = comments.slice(1).find((line) => line.length > 0 && !/^top:/.test(line)) ?? '';
  return text.length > 90 ? text.slice(0, 88).replace(/\s+\S*$/, '') + '…' : text;
}

const fileExamples: Example[] = Object.entries(files)
  .sort(([left], [right]) => left.localeCompare(right))
  .map(([path, source]) => {
    const comments = commentLines(source);
    return {
      id: path.split('/').pop()?.replace(/\.phdl$/, '') ?? path,
      title: titleOf(path, comments),
      description: descriptionOf(comments),
      source,
    };
  });

export const STARTER: Example = {
  id: 'starter',
  title: 'Starter: 4-bit adder',
  description: 'Full adders chained into a ripple-carry adder, plus a free-running counter.',
  source: STARTER_SOURCE,
};

export const EXAMPLES: Example[] = [...fileExamples, STARTER];

export const DEFAULT_EXAMPLE: Example = STARTER;
