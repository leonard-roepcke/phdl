import { byRecent, addProject, loadProjects, putProject, removeProject, saveProjects, uniqueProjectName, newId, type ProjectIndex } from './project-store';
import { tabKey, tabsOf, withEdit, type EditorTab, type FileKey, type Project } from './project';

export type SaveState = 'saved' | 'saving' | 'draft';

export interface Opened {
  project: Project;
  tab: EditorTab;
  key: FileKey;
  text: string;
}

const AUTOSAVE_MS = 700;

export class ProjectSession {
  private index: ProjectIndex;
  private current: Project;
  private stored = false;
  private draftDirty = false;
  private currentTab: EditorTab = 'design';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners: (() => void)[] = [];

  constructor(private readonly starter: () => Project) {
    this.index = loadProjects(starter);
    this.current = starter();
  }

  get projects(): Project[] {
    const projects = this.index.projects.map((project) => (this.stored && project.id === this.current.id ? this.current : project));
    return byRecent(projects);
  }

  get project(): Project {
    return this.current;
  }

  get isDraft(): boolean {
    return !this.stored;
  }

  get tab(): EditorTab {
    return this.currentTab;
  }

  get key(): FileKey {
    return tabKey(this.current.lang, this.currentTab);
  }

  get state(): SaveState {
    if (!this.stored) return 'draft';
    return this.timer !== null ? 'saving' : 'saved';
  }

  get hasUnsavedDraft(): boolean {
    return !this.stored && this.draftDirty;
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  opened(): Opened {
    return { project: this.current, tab: this.currentTab, key: this.key, text: this.current.files[this.key] };
  }

  find(id: string): Project | undefined {
    return this.projects.find((project) => project.id === id);
  }

  openInitial(): Opened {
    const project = this.find(this.index.activeId ?? '') ?? this.projects[0];
    return project ? this.open(project.id) : this.create(this.starter());
  }

  openDraft(project: Project): Opened {
    this.flush();
    this.current = { ...project, name: uniqueProjectName(this.index.projects, project.name) };
    this.stored = false;
    this.draftDirty = false;
    this.currentTab = 'design';
    this.notify();
    return this.opened();
  }

  edit(text: string): void {
    this.update(withEdit(this.current, this.key, text, Date.now()));
  }

  setFile(key: FileKey, text: string): void {
    this.update(withEdit(this.current, key, text, Date.now()));
  }

  replace(project: Project): void {
    if (!tabsOf(project.lang).includes(this.currentTab)) this.currentTab = 'test';
    this.update(project);
  }

  setTab(tab: EditorTab): Opened {
    this.currentTab = tabsOf(this.current.lang).includes(tab) ? tab : 'design';
    this.notify();
    return this.opened();
  }

  save(): boolean {
    this.clearTimer();
    if (!this.stored) {
      const added = addProject(this.index, this.current);
      this.current = added.project;
      this.stored = true;
      return this.commit(added.index);
    }
    return this.commit(putProject(this.index, this.current));
  }

  flush(): void {
    if (this.timer !== null) this.save();
  }

  rename(desired: string): string {
    const name = uniqueProjectName(this.index.projects, desired, this.current.id);
    this.current = { ...this.current, name, modified: Date.now() };
    if (this.stored) this.commit(putProject(this.index, this.current));
    else this.notify();
    return name;
  }

  renameStored(id: string, desired: string): string | null {
    if (this.stored && id === this.current.id) return this.rename(desired);
    const project = this.find(id);
    if (!project) return null;
    const name = uniqueProjectName(this.index.projects, desired, id);
    this.commit(putProject(this.index, { ...project, name }));
    return name;
  }

  create(project: Project): Opened {
    this.flush();
    const added = addProject(this.index, project);
    this.current = added.project;
    this.stored = true;
    this.currentTab = 'design';
    this.commit(added.index);
    return this.opened();
  }

  open(id: string): Opened {
    this.flush();
    const project = this.index.projects.find((candidate) => candidate.id === id);
    if (!project) return this.openInitial();
    this.current = project;
    this.stored = true;
    this.currentTab = 'design';
    this.commit({ ...this.index, activeId: id });
    return this.opened();
  }

  duplicate(id: string): Opened | null {
    this.flush();
    const project = this.find(id);
    if (!project) return null;
    const now = Date.now();
    return this.create({ ...project, id: newId(), name: `${project.name}-copy`, created: now, modified: now });
  }

  remove(id: string): Opened | null {
    this.flush();
    const wasCurrent = this.stored && id === this.current.id;
    this.commit(removeProject(this.index, id));
    if (!wasCurrent) return null;
    const next = this.projects.filter((project) => project.id !== id)[0];
    return next ? this.open(next.id) : this.create(this.starter());
  }

  private update(project: Project): void {
    if (project === this.current) return;
    this.current = project;
    if (this.stored) this.scheduleAutosave();
    else this.draftDirty = true;
    this.notify();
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

  private commit(index: ProjectIndex): boolean {
    this.index = index;
    const ok = saveProjects(index);
    this.notify();
    return ok;
  }

  private notify(): void {
    this.listeners.forEach((listener) => listener());
  }
}
