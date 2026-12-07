import {
  addFile,
  byRecent,
  findFile,
  loadIndex,
  removeFile,
  saveIndex,
  setActive,
  uniqueName,
  updateFile,
  type FileIndex,
  type PhdlFile,
} from './store';

export type SaveState = 'saved' | 'saving' | 'unsaved' | 'draft';

interface CurrentDocument {
  id: string | null;
  name: string;
  baseline: string;
}

export interface Opened {
  name: string;
  source: string;
}

const AUTOSAVE_MS = 700;

export class FileSession {
  private index: FileIndex;
  private current: CurrentDocument = { id: null, name: 'untitled.phdl', baseline: '' };
  private buffer = '';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners: (() => void)[] = [];

  constructor(private readonly starterSource: string) {
    this.index = loadIndex(starterSource);
  }

  get files(): PhdlFile[] {
    return byRecent(this.index.files);
  }

  get name(): string {
    return this.current.name;
  }

  get activeId(): string | null {
    return this.current.id;
  }

  get state(): SaveState {
    if (this.current.id === null) return 'draft';
    if (this.timer !== null) return 'saving';
    return this.buffer === this.current.baseline ? 'saved' : 'unsaved';
  }

  get hasUnsavedDraft(): boolean {
    return this.current.id === null && this.buffer !== this.current.baseline;
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  openInitial(): Opened {
    const file = findFile(this.index, this.index.activeId) ?? this.files[0];
    return file ? this.open(file.id) : this.create('starter.phdl', this.starterSource);
  }

  openDraft(name: string, source: string): Opened {
    this.flush();
    this.current = { id: null, name: uniqueName(this.index, name), baseline: source };
    this.buffer = source;
    this.notify();
    return { name: this.current.name, source };
  }

  edit(source: string): void {
    this.buffer = source;
    if (this.current.id !== null && source !== this.current.baseline) this.scheduleAutosave();
    this.notify();
  }

  save(): boolean {
    this.clearTimer();
    if (this.current.id === null) {
      const created = addFile(this.index, this.current.name, this.buffer);
      this.current = { id: created.file.id, name: created.file.name, baseline: this.buffer };
      return this.commit(created.index);
    }
    const id = this.current.id;
    this.current = { ...this.current, baseline: this.buffer };
    return this.commit(updateFile(this.index, id, { source: this.buffer }));
  }

  flush(): void {
    if (this.timer !== null) this.save();
  }

  rename(desired: string): string {
    const name = uniqueName(this.index, desired, this.current.id ?? undefined);
    this.current = { ...this.current, name };
    if (this.current.id !== null) this.commit(updateFile(this.index, this.current.id, { name }));
    else this.notify();
    return name;
  }

  renameFile(id: string, desired: string): string {
    if (id === this.current.id) return this.rename(desired);
    const name = uniqueName(this.index, desired, id);
    this.commit(updateFile(this.index, id, { name }));
    return name;
  }

  create(name: string, source: string): Opened {
    this.flush();
    const created = addFile(this.index, name, source);
    this.current = { id: created.file.id, name: created.file.name, baseline: source };
    this.buffer = source;
    this.commit(created.index);
    return { name: created.file.name, source };
  }

  open(id: string): Opened {
    this.flush();
    const file = findFile(this.index, id);
    if (!file) return this.openInitial();
    this.current = { id: file.id, name: file.name, baseline: file.source };
    this.buffer = file.source;
    this.commit(setActive(this.index, file.id));
    return { name: file.name, source: file.source };
  }

  duplicate(id: string): Opened | null {
    this.flush();
    const file = findFile(this.index, id);
    if (!file) return null;
    const source = file.id === this.current.id ? this.buffer : file.source;
    return this.create(file.name.replace(/\.phdl$/, '-copy.phdl'), source);
  }

  remove(id: string): Opened | null {
    this.flush();
    const wasCurrent = id === this.current.id;
    this.commit(removeFile(this.index, id));
    if (!wasCurrent) return null;
    const next = this.files[0];
    return next ? this.open(next.id) : this.create('untitled.phdl', this.starterSource);
  }

  private scheduleAutosave(): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.save();
    }, AUTOSAVE_MS);
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private commit(index: FileIndex): boolean {
    this.index = index;
    const ok = saveIndex(index);
    this.notify();
    return ok;
  }

  private notify(): void {
    this.listeners.forEach((listener) => listener());
  }
}
