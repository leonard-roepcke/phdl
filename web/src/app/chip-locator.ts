import type { Engine, SchematicView } from '../engine/types';

const MAX_VIEWS = 600;

function childPaths(view: SchematicView): { chip: string; path: string }[] {
  return view.nodes
    .filter((node) => node.kind === 'chip' && typeof node.path === 'string' && typeof node.chip === 'string')
    .map((node) => ({ chip: node.chip as string, path: node.path as string }));
}

export async function findInstancePath(engine: Engine, chipName: string): Promise<string | null> {
  const queue = [''];
  for (let visited = 0; queue.length > 0 && visited < MAX_VIEWS; visited++) {
    const view = await engine.view(queue.shift() ?? '');
    const children = view ? childPaths(view) : [];
    const match = children.find((child) => child.chip === chipName);
    if (match) return match.path;
    queue.push(...children.map((child) => child.path));
  }
  return null;
}

export function withTopDirective(source: string, chipName: string): string {
  return `# top: ${chipName}\n${source}`;
}
