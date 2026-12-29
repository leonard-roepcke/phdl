import { el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import { toast } from '../ui/toast';
import { confirmDialog } from '../ui/confirm';
import { ProjectSession, type Opened } from './session';
import { createFileMenu, type FileMenu } from './file-menu';
import { createFileBrowser, type FileBrowser } from './file-browser';
import { downloadBlob, downloadText, hasDraggedFiles, pickFiles, readFiles } from './transfer';
import { groupImports } from './import-groups';
import { newId } from './project-store';
import { zipStore } from './zip';
import { switchLanguage, syncKind, type Translators } from './language-switch';
import { readLayout, writeLayout, extractLegacyLayout } from '../schematic/saved-layout';
import type { Offset } from '../schematic/arrange';
import {
  FILE_KEYS, LANGS, LANG_LABEL, fileName, isFresh, kindOf, keysOf, langOf, newProject, tabOf,
  type EditorTab, type FileKey, type Lang, type Project, type ProjectFiles,
} from './project';

export interface ProjectHost {
  load(opened: Opened): void;
  translators(): Translators;
  testTemplate(lang: Lang, projectName: string): Partial<ProjectFiles>;
  changed(): void;
}

export interface SharedDesign {
  source: string;
  lang: Lang;
}

const NEW_PROJECT_SOURCE = `# A new phdl design. Its tests live in the Tests tab above.

chip Main(a, b) -> out:
    out = a ^ b
`;

function sharedProject(shared: SharedDesign): Project {
  const extracted = shared.lang === 'phdl' ? extractLegacyLayout(shared.source) : { source: shared.source, layout: '' };
  const files = { [keysOf('design', shared.lang)[0]]: extracted.source, layout: extracted.layout };
  return newProject(newId(), 'shared', shared.lang, files, Date.now());
}

export class ProjectController {
  readonly menu: FileMenu;
  readonly browser: FileBrowser;
  private readonly session: ProjectSession;
  private switching = false;

  constructor(private readonly host: ProjectHost, starterSource: string) {
    this.session = new ProjectSession(() => newProject(newId(), 'starter', 'phdl', { phdl: starterSource }, Date.now()));
    this.menu = createFileMenu({
      onNew: () => void this.newProject(),
      onBrowse: () => this.browse(),
      onSave: () => this.save(),
      onRename: (name) => this.rename(name),
      onDuplicate: () => this.duplicate(this.session.project.id),
      onImport: () => void this.importFromPicker(),
      onDownloadFile: () => this.downloadFile(),
      onDownloadProject: () => void this.downloadProject(this.session.project),
      onOpen: (id) => void this.openProject(id),
      onOpenFile: (key) => void this.openFile(key),
    });
    this.browser = createFileBrowser({
      onOpen: (id) => void this.openProject(id),
      onRename: (id, name) => this.session.renameStored(id, name),
      onDuplicate: (id) => this.duplicate(id),
      onDownload: (id) => void this.downloadById(id),
      onDelete: (id) => void this.deleteProject(id),
      onNew: () => void this.newProject(),
      onImport: () => void this.importFromPicker(),
    });
    this.session.onChange(() => this.render());
    window.addEventListener('beforeunload', (event) => this.beforeUnload(event));
    window.addEventListener('pagehide', () => this.session.flush());
  }

  get project(): Project {
    return this.session.project;
  }

  get lang(): Lang {
    return this.session.project.lang;
  }

  get tab(): EditorTab {
    return this.session.tab;
  }

  get key(): FileKey {
    return this.session.key;
  }

  get isDraft(): boolean {
    return this.session.isDraft;
  }

  openInitial(shared: SharedDesign | null): Opened {
    return shared !== null ? this.session.openDraft(sharedProject(shared)) : this.session.openInitial();
  }

  edited(text: string): void {
    this.session.edit(text);
  }

  replaceProject(project: Project): void {
    this.session.replace(project);
  }

  switchTab(tab: EditorTab): void {
    if (tab === this.tab) return;
    const opened = this.session.setTab(tab);
    if (tab !== 'design' && opened.text.trim() === '' && !this.testsExist()) this.fillTemplate();
    this.show(this.session.opened());
  }

  async switchLanguage(target: Lang): Promise<boolean> {
    if (target === this.lang) return true;
    if (this.switching) return false;
    this.switching = true;
    const before = this.session.project;
    const result = await switchLanguage(before, target, this.host.translators());
    this.switching = false;
    if (!result.ok) {
      toast(`Can't switch to ${LANG_LABEL[target]}`, 'warning', `${result.file} line ${result.error.line}: ${result.error.msg}`);
      return false;
    }
    if (this.session.project !== before) return false;
    this.session.replace(result.project);
    this.show(this.session.opened());
    return true;
  }

  cycleLanguage(): void {
    void this.switchLanguage(LANGS[(LANGS.indexOf(this.lang) + 1) % LANGS.length]);
  }

  layoutOf(chip: string): Map<string, Offset> | null {
    return readLayout(this.project.files.layout, chip);
  }

  saveLayout(chip: string, positions: Map<string, Offset> | null): void {
    if (!positions && !this.layoutOf(chip)) return;
    this.session.setFile('layout', writeLayout(this.project.files.layout, chip, positions));
  }

  designOf(projectName: string): string | null {
    const name = projectName.replace(/\.phdl$/i, '').toLowerCase();
    const project = this.session.projects.find((candidate) => candidate.name.toLowerCase() === name);
    return project ? project.files.phdl : null;
  }

  save(): void {
    const wasDraft = this.isDraft;
    if (!this.session.save()) {
      toast('Could not save', 'warning', 'Browser storage is full or unavailable. Download the project to keep it.');
      return;
    }
    if (wasDraft) history.replaceState(null, '', window.location.pathname + window.location.search);
    toast(wasDraft ? `Saved as ${this.project.name}` : 'Saved', 'success', wasDraft ? 'It now lives in your projects.' : undefined);
  }

  browse(): void {
    this.browser.show(this.session.projects, this.isDraft ? null : this.project.id);
  }

  async newProject(): Promise<void> {
    if (!(await this.leaveDraft())) return;
    this.show(this.session.create(newProject(newId(), 'untitled', 'phdl', { phdl: NEW_PROJECT_SOURCE }, Date.now())));
    requestAnimationFrame(() => this.menu.startRename());
  }

  async openPath(id: string | null, name: string, source: string): Promise<string | null> {
    if (this.isDraft || this.project.id !== id) {
      if (!(await this.leaveDraft())) return null;
      const known = id !== null && this.session.find(id) !== undefined;
      this.show(known ? this.session.open(id) : this.session.create(newProject(newId(), name, 'phdl', { phdl: source }, Date.now())));
    }
    if (!(await this.switchLanguage('phdl'))) return null;
    this.switchTab('design');
    return this.project.id;
  }

  async openCopy(name: string, source: string, label: string): Promise<void> {
    if (!(await this.leaveDraft())) return;
    const opened = this.session.create(newProject(newId(), name, 'phdl', { phdl: source }, Date.now()));
    this.show(opened);
    toast(`Opened ${label}`, 'success', `as project ${opened.project.name} — your other projects are untouched.`);
  }

  async openScratch(name: string, source: string): Promise<void> {
    if (!(await this.leaveDraft())) return;
    this.show(this.session.openDraft(newProject(newId(), name, 'phdl', { phdl: source }, Date.now())));
    toast('Snippet opened in a scratch project', 'success', 'Press Ctrl+S to keep it — your projects are untouched.');
  }

  async importFiles(files: Iterable<File>): Promise<void> {
    const { imported, rejected } = await readFiles(files);
    if (rejected.length > 0) toast('Skipped unsupported files', 'warning', rejected.join(', '));
    const groups = groupImports(imported);
    if (groups.length === 0 || !(await this.leaveDraft())) return;
    const opened = groups.map((group) => this.session.create(newProject(newId(), group.name, group.lang, group.files, Date.now()))).at(-1);
    if (opened) this.show(opened);
    toast(groups.length === 1 ? `Imported ${opened?.project.name}` : `Imported ${groups.length} projects`, 'success', `${imported.length} ${imported.length === 1 ? 'file' : 'files'}`);
  }

  bindDropTarget(target: HTMLElement): void {
    const overlay = el('div', { class: 'drop-overlay' }, [
      el('div', { class: 'drop-card' }, [icon(ICONS.upload), el('div', { class: 'drop-title', text: 'Drop to import' }), el('div', { class: 'drop-detail', text: '.phdl, .hdl, .tst, .cmp and .vhd files open as projects' })]),
    ]);
    target.append(overlay);
    let depth = 0;
    const showOverlay = (visible: boolean) => overlay.classList.toggle('is-visible', visible);
    target.addEventListener('dragenter', (event) => {
      if (!hasDraggedFiles(event)) return;
      event.preventDefault();
      depth++;
      showOverlay(true);
    });
    target.addEventListener('dragover', (event) => {
      if (hasDraggedFiles(event)) event.preventDefault();
    });
    target.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) showOverlay(false);
    });
    target.addEventListener('drop', (event) => {
      if (!hasDraggedFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      depth = 0;
      showOverlay(false);
      void this.importFiles(event.dataTransfer?.files ?? []);
    }, true);
  }

  private testsExist(): boolean {
    return keysOf('test', this.lang).some((key) => this.project.files[key].trim() !== '');
  }

  private fillTemplate(): void {
    const template = this.host.testTemplate(this.lang, this.project.name);
    keysOf('test', this.lang).forEach((key) => this.session.setFile(key, template[key] ?? ''));
  }

  private show(opened: Opened): void {
    if (!this.isDraft && window.location.hash) history.replaceState(null, '', window.location.pathname + window.location.search);
    this.host.load(opened);
  }

  private render(): void {
    this.menu.update({ project: this.project, state: this.session.state, activeKey: this.key, recent: this.session.projects });
    this.host.changed();
    if (this.browser.modal.isOpen) this.browser.refresh(this.session.projects, this.isDraft ? null : this.project.id);
  }

  private rename(desired: string): void {
    const previous = this.project.name;
    const name = this.session.rename(desired);
    if (name !== previous) toast(`Renamed to ${name}`, 'success');
  }

  private async openProject(id: string): Promise<void> {
    if ((!this.isDraft && id === this.project.id) || !(await this.leaveDraft())) return;
    this.show(this.session.open(id));
  }

  private async openFile(key: FileKey): Promise<void> {
    const lang = langOf(key);
    if (lang === null || !(await this.switchLanguage(lang))) return;
    this.switchTab(tabOf(key));
  }

  private duplicate(id: string): void {
    const draft = this.isDraft && id === this.project.id;
    const opened = draft ? this.session.create({ ...this.project, id: newId(), name: `${this.project.name}-copy` }) : this.session.duplicate(id);
    if (!opened) return;
    this.show(opened);
    toast(`Duplicated as ${opened.project.name}`, 'success');
  }

  private async deleteProject(id: string): Promise<void> {
    const project = this.session.find(id);
    if (!project) return;
    const confirmed = await confirmDialog({
      title: `Delete ${project.name}?`,
      message: 'This removes the project and all its files from this browser. It cannot be undone — download it first if you want to keep a copy.',
      confirmLabel: 'Delete project',
      danger: true,
    });
    if (!confirmed) return;
    const next = this.session.remove(id);
    if (next) this.show(next);
    toast(`Deleted ${project.name}`, 'info');
  }

  private downloadFile(): void {
    const name = fileName(this.project.name, this.key);
    downloadText(name, this.project.files[this.key]);
    toast(`Downloaded ${name}`, 'success');
  }

  private async downloadById(id: string): Promise<void> {
    const project = this.session.find(id);
    if (project) await this.downloadProject(project);
  }

  private async completed(project: Project): Promise<Project> {
    let current = project;
    for (const lang of LANGS) {
      for (const kind of ['design', 'test'] as const) {
        const synced = await syncKind(current, kind, lang, this.host.translators());
        if (synced.ok) current = synced.project;
      }
    }
    return current;
  }

  private async downloadProject(project: Project): Promise<void> {
    const complete = await this.completed(project);
    const keys = FILE_KEYS.filter((key) => {
      const kind = kindOf(key);
      const lang = langOf(key);
      const current = kind === null || lang === null || isFresh(complete, kind, lang);
      return current && complete.files[key].trim() !== '';
    });
    const entries = keys.map((key) => ({ name: `${complete.name}/${fileName(complete.name, key)}`, text: complete.files[key] }));
    downloadBlob(`${complete.name}.zip`, new Blob([zipStore(entries, new Date()) as BlobPart], { type: 'application/zip' }));
    toast(`Downloaded ${complete.name}.zip`, 'success', `${entries.length} ${entries.length === 1 ? 'file' : 'files'}`);
  }

  private async importFromPicker(): Promise<void> {
    await this.importFiles(await pickFiles());
  }

  private async leaveDraft(): Promise<boolean> {
    if (!this.session.hasUnsavedDraft) return true;
    return confirmDialog({
      title: `Discard changes to ${this.project.name}?`,
      message: 'This shared project is not saved to your projects yet. Press Ctrl+S first to keep it.',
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
