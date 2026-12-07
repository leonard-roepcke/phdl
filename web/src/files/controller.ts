import { el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import { toast } from '../ui/toast';
import { confirmDialog } from '../ui/confirm';
import { FileSession, type Opened } from './session';
import { createFileMenu, type FileMenu } from './file-menu';
import { createFileBrowser, type FileBrowser } from './file-browser';
import { downloadText, hasDraggedFiles, pickFiles, readFiles } from './transfer';
import type { PhdlFile } from './store';
import { designFiles, designNameOf, fileNamed, isTestFile, testNameOf, type EditorTab } from './pairs';

export interface DocumentHost {
  load(opened: Opened): void;
  currentSource(): string;
  testTemplate(designName: string): string;
}

const NEW_FILE_SOURCE = `# A new phdl design. Its tests live in the Tests tab above.

chip Main(a, b) -> out:
    out = a ^ b
`;

export class FileController {
  readonly menu: FileMenu;
  readonly browser: FileBrowser;
  private readonly session: FileSession;

  constructor(private readonly host: DocumentHost, starterSource: string) {
    this.session = new FileSession(starterSource);
    this.menu = createFileMenu({
      onNew: () => void this.newFile(),
      onBrowse: () => this.browse(),
      onSave: () => this.save(),
      onRename: (name) => this.rename(name),
      onDuplicate: () => this.duplicateCurrent(),
      onImport: () => void this.importFromPicker(),
      onExport: () => this.exportCurrent(),
      onOpen: (id) => void this.openFile(id),
    });
    this.browser = createFileBrowser({
      onOpen: (id) => void this.openFile(id),
      onDuplicate: (id) => this.duplicate(id),
      onDownload: (id) => this.download(id),
      onDelete: (id) => void this.deleteFile(id),
      onNew: () => void this.newFile(),
      onImport: () => void this.importFromPicker(),
    });
    this.session.onChange(() => this.render());
    window.addEventListener('beforeunload', (event) => this.beforeUnload(event));
    window.addEventListener('pagehide', () => this.session.flush());
  }

  get name(): string {
    return this.session.name;
  }

  get designName(): string {
    return designNameOf(this.session.name);
  }

  get tab(): EditorTab {
    return isTestFile(this.session.name) ? 'test' : 'design';
  }

  switchTab(tab: EditorTab): void {
    if (tab === this.tab) return;
    if (this.isDraft) this.session.save();
    const design = this.designName;
    const target = tab === 'test' ? testNameOf(design) : design;
    const existing = fileNamed(this.session.files, target);
    if (existing) {
      this.show(this.session.open(existing.id));
      return;
    }
    this.show(this.session.create(target, tab === 'test' ? this.host.testTemplate(design) : NEW_FILE_SOURCE));
  }

  get isDraft(): boolean {
    return this.session.activeId === null;
  }

  openInitial(shared: string | null): Opened {
    return shared !== null ? this.session.openDraft('shared.phdl', shared) : this.session.openInitial();
  }

  edited(source: string): void {
    this.session.edit(source);
  }

  save(): void {
    const wasDraft = this.isDraft;
    const ok = this.session.save();
    if (!ok) {
      toast('Could not save', 'warning', 'Browser storage is full or unavailable. Download the file to keep it.');
      return;
    }
    if (wasDraft) history.replaceState(null, '', window.location.pathname + window.location.search);
    toast(wasDraft ? `Saved as ${this.session.name}` : 'Saved', 'success', wasDraft ? 'It now lives in your files.' : undefined);
  }

  browse(): void {
    const files = designFiles(this.session.files);
    this.browser.show(files, fileNamed(files, this.designName)?.id ?? this.session.activeId);
  }

  async newFile(): Promise<void> {
    if (!(await this.leaveDraft())) return;
    this.show(this.session.create('untitled.phdl', NEW_FILE_SOURCE));
    requestAnimationFrame(() => this.menu.startRename());
  }

  sourceOf(name: string): string | null {
    const file = this.session.files.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
    return file?.source ?? null;
  }

  async openCopy(name: string, source: string, label: string): Promise<void> {
    if (!(await this.leaveDraft())) return;
    const opened = this.session.create(name, source);
    this.show(opened);
    toast(`Opened ${label}`, 'success', `as ${opened.name} — your other files are untouched.`);
  }

  async openScratch(name: string, source: string): Promise<void> {
    if (!(await this.leaveDraft())) return;
    this.show(this.session.openDraft(name, source));
    toast('Snippet opened in a scratch file', 'success', 'Press Ctrl+S to keep it — your files are untouched.');
  }

  async importFiles(files: Iterable<File>): Promise<void> {
    const { imported, rejected } = await readFiles(files);
    if (rejected.length > 0) toast('Skipped unsupported files', 'warning', rejected.join(', '));
    if (imported.length === 0 || !(await this.leaveDraft())) return;
    const opened = imported.map((file) => this.session.create(file.name, file.source)).at(-1);
    if (opened) this.show(opened);
    toast(imported.length === 1 ? `Imported ${opened?.name}` : `Imported ${imported.length} files`, 'success');
  }

  bindDropTarget(target: HTMLElement): void {
    const overlay = el('div', { class: 'drop-overlay' }, [
      el('div', { class: 'drop-card' }, [icon(ICONS.upload), el('div', { class: 'drop-title', text: 'Drop to import' }), el('div', { class: 'drop-detail', text: '.phdl files open as new files' })]),
    ]);
    target.append(overlay);
    let depth = 0;
    const show = (visible: boolean) => overlay.classList.toggle('is-visible', visible);
    target.addEventListener('dragenter', (event) => {
      if (!hasDraggedFiles(event)) return;
      event.preventDefault();
      depth++;
      show(true);
    });
    target.addEventListener('dragover', (event) => {
      if (hasDraggedFiles(event)) event.preventDefault();
    });
    target.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) show(false);
    });
    target.addEventListener('drop', (event) => {
      if (!hasDraggedFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      depth = 0;
      show(false);
      void this.importFiles(event.dataTransfer?.files ?? []);
    }, true);
  }

  private show(opened: Opened): void {
    if (!this.isDraft && window.location.hash) history.replaceState(null, '', window.location.pathname + window.location.search);
    this.host.load(opened);
  }

  private render(): void {
    const files = designFiles(this.session.files);
    const activeId = fileNamed(files, this.designName)?.id ?? this.session.activeId;
    this.menu.update(this.designName, this.session.state, files, activeId);
    if (this.browser.modal.isOpen) this.browser.refresh(files, activeId);
  }

  private rename(desired: string): void {
    const previous = this.designName;
    const design = fileNamed(this.session.files, previous);
    const test = fileNamed(this.session.files, testNameOf(previous));
    const name = design ? this.session.renameFile(design.id, desired) : this.session.rename(desired);
    if (test) this.session.renameFile(test.id, testNameOf(name));
    if (name !== previous) toast(`Renamed to ${name}`, 'success');
  }

  private async openFile(id: string): Promise<void> {
    if (id === this.session.activeId || !(await this.leaveDraft())) return;
    this.show(this.session.open(id));
  }

  private duplicateCurrent(): void {
    if (this.session.activeId === null) {
      void this.openCopy(this.session.name, this.host.currentSource(), 'a copy');
      return;
    }
    this.duplicate(this.session.activeId);
  }

  private duplicate(id: string): void {
    const opened = this.session.duplicate(id);
    if (!opened) return;
    this.show(opened);
    toast(`Duplicated as ${opened.name}`, 'success');
  }

  private async deleteFile(id: string): Promise<void> {
    const file = this.findFile(id);
    if (!file) return;
    const confirmed = await confirmDialog({
      title: `Delete ${file.name}?`,
      message: 'This removes the file from this browser. It cannot be undone — download it first if you want to keep a copy.',
      confirmLabel: 'Delete file',
      danger: true,
    });
    if (!confirmed) return;
    const test = fileNamed(this.session.files, testNameOf(file.name));
    const ids = [id, test?.id].filter((value): value is string => value !== undefined);
    const ordered = [...ids.filter((value) => value !== this.session.activeId), ...ids.filter((value) => value === this.session.activeId)];
    const next = ordered.map((value) => this.session.remove(value)).find((opened) => opened !== null);
    if (next) this.show(next);
    toast(`Deleted ${file.name}`, 'info');
  }

  private exportCurrent(): void {
    downloadText(this.session.name, this.host.currentSource());
    toast(`Downloaded ${this.session.name}`, 'success');
  }

  private download(id: string): void {
    const file = this.findFile(id);
    if (!file) return;
    const source = id === this.session.activeId ? this.host.currentSource() : file.source;
    downloadText(file.name, source);
  }

  private async importFromPicker(): Promise<void> {
    await this.importFiles(await pickFiles());
  }

  private findFile(id: string): PhdlFile | undefined {
    return this.session.files.find((file) => file.id === id);
  }

  private async leaveDraft(): Promise<boolean> {
    if (!this.session.hasUnsavedDraft) return true;
    return confirmDialog({
      title: `Discard changes to ${this.session.name}?`,
      message: 'This shared design is not saved to your files yet. Press Ctrl+S first to keep it.',
      confirmLabel: 'Discard',
      danger: true,
    });
  }

  private beforeUnload(event: BeforeUnloadEvent): void {
    this.session.flush();
    if (!this.session.hasUnsavedDraft) return;
    event.preventDefault();
    event.returnValue = '';
  }
}
