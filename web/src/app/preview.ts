import type { CompileResult, Engine, SchematicView } from '../engine/types';
import { startEngine } from '../engine/client';
import { withTopDirective } from './chip-locator';

export class PreviewEngine {
  private engine: Promise<Engine> | null = null;

  constructor(private readonly wasmUrl: string) {}

  async open(source: string, chipName: string): Promise<CompileResult> {
    const engine = await this.ready();
    return engine.compile(withTopDirective(source, chipName));
  }

  async view(path: string): Promise<SchematicView | null> {
    return (await this.ready()).view(path);
  }

  private ready(): Promise<Engine> {
    this.engine ??= startEngine(this.wasmUrl).then(({ engine }) => engine);
    return this.engine;
  }
}
