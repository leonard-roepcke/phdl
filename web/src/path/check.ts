import type { Engine } from '../engine/types.ts';
import { formatHex, parseHex } from '../util/hex.ts';
import type { Level, LevelRow } from './levels.ts';

type CheckEngine = Pick<Engine, 'compileLang' | 'setInput' | 'step' | 'view'>;

async function rowPasses(engine: CheckEngine, row: LevelRow, widths: Map<string, number>, clocked: boolean): Promise<boolean> {
  for (const [name, value] of Object.entries(row.set)) {
    const width = widths.get(name);
    if (width === undefined) return false;
    await engine.setInput(name, formatHex(BigInt(value), width), width);
  }
  if (clocked) await engine.step(1);
  const ports = (await engine.view(''))?.ports ?? [];
  return Object.entries(row.expect).every(([name, value]) => {
    const port = ports.find((candidate) => candidate.dir === 'out' && candidate.name === name);
    return port !== undefined && parseHex(port.value) === BigInt(value);
  });
}

export async function checkLevel(engine: CheckEngine, lang: number, source: string, level: Level, isStale: () => boolean = () => false): Promise<boolean[] | null> {
  const compiled = await engine.compileLang(lang, source, level.chip);
  if (!compiled.ok || compiled.top !== level.chip) return isStale() ? null : level.rows.map(() => false);
  const widths = new Map(compiled.inputs.map((port) => [port.name, port.width]));
  const passed: boolean[] = [];
  for (const row of level.rows) {
    if (isStale()) return null;
    passed.push(await rowPasses(engine, row, widths, level.clocked));
  }
  return passed;
}
