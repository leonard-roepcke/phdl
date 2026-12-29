import type { Engine, PortInfo, SchematicView } from '../engine/types';
import { formatHex } from '../util/hex';
import { withoutChip } from '../visual/source';
import { createCard } from './card';
import { checkLevel } from './check';
import { emptyChip, levelOf, withLevel, type Level } from './levels';
import { createMap } from './map';
import { nextChip, withSolved, type Progress } from './progress';

export interface PathHost {
  progress: Progress;
  save(progress: Progress): void;
  checker(): Promise<Engine>;
  projectId(): string;
  source(): string;
  openProject(id: string | null, source: string): Promise<string | null>;
  showChip(chip: string, source: string): void;
  setInput(name: string, hex: string, width: number): void;
  freeBuild(): void;
}

export class PathController {
  readonly card = createCard({
    onNext: () => this.next(),
    onMap: () => this.map.show(this.progress.solved, this.level?.chip ?? this.progress.chip),
    onRestart: () => void this.restart(),
    onTry: (row) => this.tryRow(row),
  });
  readonly map = createMap((chip) => void this.go(chip));
  private progress: Progress;
  private level: Level | null = null;
  private passed: boolean[] = [];
  private inputs: PortInfo[] = [];
  private checks = 0;
  private checking: Promise<void> = Promise.resolve();

  constructor(private readonly host: PathHost) {
    this.progress = host.progress;
  }

  get current(): Level | null {
    return this.level;
  }

  get savedChip(): string {
    return this.progress.chip;
  }

  isPathProject(projectId: string): boolean {
    return this.progress.projectId === projectId;
  }

  async open(): Promise<void> {
    await this.go(this.progress.chip);
  }

  async go(chip: string): Promise<void> {
    const level = levelOf(chip);
    if (!level) return;
    const projectId = await this.host.openProject(this.progress.projectId, withLevel('', level));
    if (!projectId) return;
    this.update({ ...this.progress, projectId, chip });
    this.host.showChip(chip, withLevel(this.host.source(), level));
  }

  compiled(chip: string, inputs: PortInfo[]): void {
    const level = this.isPathProject(this.host.projectId()) ? levelOf(chip) : null;
    if (level?.chip !== this.level?.chip) this.passed = [];
    this.level = level;
    this.inputs = inputs;
    if (!level) return;
    if (this.progress.chip !== chip) this.update({ ...this.progress, chip });
    this.render();
  }

  check(lang: number): void {
    const { level } = this;
    if (!level) return;
    const seq = ++this.checks;
    const source = this.host.source();
    const isStale = () => seq !== this.checks;
    this.checking = this.checking.then(async () => {
      if (isStale()) return;
      const passed = await checkLevel(await this.host.checker(), lang, source, level, isStale);
      if (passed === null || isStale() || this.level !== level) return;
      this.passed = passed;
      if (passed.every(Boolean)) this.update(withSolved(this.progress, level.chip));
      this.render();
    }).catch((error: unknown) => console.error(error));
  }

  leave(): void {
    this.checks += 1;
    this.level = null;
  }

  viewed(view: SchematicView | null): void {
    if (!view || view.path !== '' || !this.level) return;
    this.card.markRow(new Map(view.ports.filter((port) => port.dir === 'in').map((port) => [port.name, port.value])), this.level);
  }

  private render(): void {
    if (!this.level) return;
    this.card.show({ level: this.level, passed: this.passed, solved: this.progress.solved, hasNext: nextChip(this.progress, this.level.chip) !== null });
  }

  private next(): void {
    const chip = this.level && nextChip(this.progress, this.level.chip);
    if (chip) void this.go(chip);
    else this.host.freeBuild();
  }

  private async restart(): Promise<void> {
    const { level } = this;
    if (!level || !(await this.host.openProject(this.progress.projectId, ''))) return;
    const without = withoutChip(this.host.source(), level.chip);
    this.host.showChip(level.chip, `${without.trim()}\n\n${emptyChip(level)}\n`.trimStart());
  }

  private tryRow(row: number): void {
    for (const [name, value] of Object.entries(this.level?.rows[row].set ?? {})) {
      const port = this.inputs.find((candidate) => candidate.name === name);
      if (port) this.host.setInput(name, formatHex(BigInt(value), port.width), port.width);
    }
  }

  private update(progress: Progress): void {
    this.progress = progress;
    this.host.save(progress);
  }
}
