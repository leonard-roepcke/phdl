import type { CompileResult, CompileSuccess, Engine, RunSpeed, TickEvent } from '../engine/types';
import { startEngine } from '../engine/client';
import { createEditor, type SourceEditor } from '../editor/editor';
import { SchematicPanel } from '../schematic/panel';
import { WaveformPanel } from '../waveform/panel';
import { DocsDrawer } from '../docs/drawer';
import { createTopbar, type Topbar } from '../ui/topbar';
import { createStatusbar, type Statusbar } from '../ui/statusbar';
import { createModal, helpContent, type Modal } from '../ui/modal';
import { createWelcome } from '../ui/welcome';
import { toast } from '../ui/toast';
import { DEFAULT_SPEED_INDEX, SPEED_STEPS, formatCount, formatHz, speedLabel } from '../ui/speed';
import { createShell, type Bars, type Shell } from './shell';
import { DEFAULT_EXAMPLE, EXAMPLES, type Example } from './examples';
import { allowedWorkspace, has, type Experience } from './experience';
import { createSettings, type Settings } from '../ui/settings';
import { showNeeded } from '../ui/needs';
import { PathController } from '../path/controller';
import { loadExperience, loadLargeTerminals, loadPanes, loadProgress, loadStatusbar, loadTopbar, loadVim, loadVisual, loadWireValues, saveExperience, saveLargeTerminals, savePanes, saveProgress, saveStatusbar, saveTopbar, saveVim, saveVisual, saveWireValues } from './storage';
import { parseWireValues, type WireValues } from '../schematic/wire-values';
import { createAppMenu, type AppMenu } from '../ui/app-menu';
import { menuSections, paneEntryId, type MenuActions } from './menu-sections';
import { PANE_NAMES, withPaneToggled, type PaneName, type PaneVisibility } from './pane-visibility';
import { addBlock, addChip, addInput, addOutput, addPart, blockName, connect, disconnect, moveConnection, setPortWidth, type ConnectTarget, type EditResult } from '../visual/edit';
import { withoutSpareWires } from '../visual/source';
import { remove, type RemoveTarget } from '../visual/remove';
import type { PaletteItem } from '../visual/palette';
import { ProjectController, type SharedDesign } from '../files/controller';
import type { Opened } from '../files/session';
import { LANG_CODE, fileName, keysOf, tabKey, tabsOf, withGenerated, type EditorTab, type FileKey, type Lang } from '../files/project';
import type { Translated, Translators } from '../files/language-switch';
import type { EditorMode } from '../editor/languages';
import { shareUrl, sharedFromHash } from './share';
import { bindShortcuts } from './shortcuts';
import { bindPaneNavigation } from './panes';
import { defineVimCommands } from '../editor/vim';
import type { TestSuite } from '../testing/parse';
import { createEditorTabs, type EditorTabs } from '../ui/editor-tabs';
import { runSuite, type SuiteResult } from '../testing/runner';
import { testTemplate } from '../testing/template';
import { parseSuite, translateTests } from '../testing/translate';
import { portTable } from '../testing/ports';
import { defaultChip, definesChip, runsAlone } from './chip-locator';

const COMPILE_DELAY_MS = 380;
const BEGINNER_HZ = 2;
const WASM_URL = new URL('phdl_engine.wasm', document.baseURI).href;

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

const MODE_OF: Record<FileKey, EditorMode> = { phdl: 'phdl', phdlTest: 'phdl', hdl: 'hdl', tst: 'tst', cmp: 'cmp', vhdl: 'vhdl', vhdlTest: 'vhdl', layout: 'phdl' };

export class App {
  private engine: Engine | null = null;
  private readonly editor: SourceEditor;
  private readonly topbar: Topbar;
  private readonly statusbar: Statusbar;
  private readonly schematic: SchematicPanel;
  private readonly waveform = new WaveformPanel();
  private readonly docs: DocsDrawer;
  private readonly help: Modal;
  private readonly welcome: Modal;
  private readonly shell: Shell;
  private design: CompileSuccess | null = null;
  private running = false;
  private speed: RunSpeed = SPEED_STEPS[DEFAULT_SPEED_INDEX];
  private compileTimer: ReturnType<typeof setTimeout> | null = null;
  private compileSeq = 0;
  private engineWork: Promise<void> = Promise.resolve();
  private readonly files: ProjectController;
  private readonly chipChoice = new Map<string, string>();
  private readonly tabs: EditorTabs;
  private vimEnabled = loadVim();
  private visualEnabled = loadVisual();
  private largeTerminals = loadLargeTerminals();
  private wireValues = loadWireValues();
  private panes: PaneVisibility = loadPanes();
  private bars: Bars = { topbar: loadTopbar(), statusbar: loadStatusbar() };
  private compiledOk = false;
  private benchBusy = false;
  private readonly menu: AppMenu = createAppMenu();
  private readonly settings: Settings;
  private readonly path: PathController;
  private experience: Experience = loadExperience() ?? 'normal';
  private checkEngine: Promise<Engine> | null = null;
  private compiledSource = '';
  private openedFrom: string[] = [];

  constructor(mount: HTMLElement, shared: SharedDesign | null) {
    this.files = new ProjectController({
      load: (opened) => this.loadDocument(opened),
      translators: () => this.translators(),
      testTemplate: (lang, name) => testTemplate(lang, name, this.design),
      changed: () => this.syncTabNames(),
    }, DEFAULT_EXAMPLE.source);
    this.settings = createSettings({
      setExperience: (level) => this.setExperience(level),
      setLargeTerminals: (enabled) => this.setLargeTerminals(enabled),
      setVisual: (enabled) => this.setVisual(enabled),
      setVim: (enabled) => this.setVim(enabled),
      setStatusbar: (statusbar) => this.setBars({ ...this.bars, statusbar }),
      setWireValues: (values) => this.setWireValues(parseWireValues({ ...this.wireValues, ...values })),
      resetPositions: () => this.schematic.resetArrangement(),
      benchmark: () => void this.benchmark(),
      shortcuts: () => this.help.open(),
    });
    this.path = this.createPath();
    this.topbar = createTopbar(this.files.menu.root, {
      onStep: () => this.step(1),
      onToggleRun: () => this.toggleRun(),
      onReset: () => void this.reset(),
      onSpeed: (speed) => this.setSpeed(speed),
    });
    this.tabs = createEditorTabs({ onSelect: (tab) => this.files.switchTab(tab), onRun: () => void this.compileNow(), onLang: (lang) => void this.files.switchLanguage(lang) });
    this.statusbar = createStatusbar();
    this.schematic = new SchematicPanel({
      onNavigate: (path) => this.onSchematicNavigate(path),
      onInput: (name, hex, width) => void this.engine?.setInput(name, hex, width),
      onPickChip: (name) => this.openChip(name),
      onOpenBlock: (chip, path) => this.openBlock(chip, path),
      onBack: () => this.navigateUp(),
      onVisualAdd: (item, chip) => this.onVisualAdd(item, chip),
      onVisualUndo: () => this.undoVisual(),
      onVisualWidth: (port, width, chip) => this.applyVisualEdit(chip, (source) => setPortWidth(source, chip, port, width)),
      onNewChip: (name) => this.createChip(name),
      onVisualConnect: (from, target, chip, width) => this.onVisualConnect(from, target, chip, width),
      onVisualDelete: (target, chip) => this.onVisualDelete(target, chip),
      onVisualMove: (from, to, chip, width) => this.onVisualMove(from, to, chip, width),
      savedLayout: (chip) => this.files.layoutOf(chip),
      onArrange: (chip, positions) => this.files.saveLayout(chip, positions),
    });
    this.docs = new DocsDrawer({
      onTry: (code) => this.trySnippet(code),
      onCopied: () => toast('Snippet copied', 'success'),
      onOpenExample: (example) => this.loadExample(example),
    }, EXAMPLES);
    this.help = createModal('help-card', helpContent(() => this.help.close()));
    this.welcome = createWelcome((level) => this.chooseExperience(level));
    this.shell = createShell({
      editorHead: this.tabs.root,
      topbar: this.topbar.root,
      schematic: this.schematic.root,
      waveform: this.waveform.root,
      statusbar: this.statusbar.root,
      menu: this.menu.root,
      onHidePane: (pane) => this.togglePane(pane),
    });
    mount.append(this.shell.root, this.docs.root, this.help.root, this.welcome.root, this.settings.modal.root, this.path.map.modal.root, this.files.browser.modal.root);
    const opened = this.files.openInitial(shared);
    if (this.path.isPathProject(this.files.project.id)) this.chipChoice.set(this.files.project.id, this.path.savedChip);
    this.editor = createEditor({
      parent: this.shell.editorHost,
      initial: opened.text,
      mode: MODE_OF[opened.key],
      onChange: (source) => this.onSourceChange(source),
      onCompile: () => void this.compileNow(),
      onCursor: (line, col) => this.statusbar.setCursor(line, col),
      onOpenChip: (name) => this.openChip(name),
      onVimMode: (mode) => this.tabs.setVim(mode),
    });
    defineVimCommands({
      save: () => this.files.save(),
      compile: () => void this.compileNow(),
      previousTab: () => this.cycleTab(-1),
      nextTab: () => this.cycleTab(1),
      browse: () => this.files.browse(),
      openChip: (name) => this.design?.chips.some((chip) => chip.name === name) && this.openChip(name),
      language: (name) => this.languageCommand(name),
    });
    this.schematic.setLargeTerminals(this.largeTerminals);
    this.schematic.setWireValues(this.wireValues);
    this.applyExperience(allowedWorkspace(this.experience, { panes: this.panes, bars: this.bars }));
    bindPaneNavigation([
      { root: this.shell.editorPane, focus: () => this.editor.focus() },
      { root: this.schematic.root, focus: () => this.schematic.focus() },
      { root: this.waveform.root, focus: () => this.waveform.root.focus() },
    ], () => this.vimActive);
    this.syncTabs();
    this.files.bindDropTarget(this.shell.editorHost);
    this.statusbar.setProblems(0, 0);
    this.topbar.setSimEnabled(false);
    bindShortcuts(this.shortcutActions());
    if (loadExperience() === null && !window.location.hash) this.welcome.open();
  }

  async start(): Promise<void> {
    const { engine, reason } = await startEngine(WASM_URL);
    this.engine = engine;
    engine.onTick((event) => this.onTick(event));
    const label = engine.kind === 'wasm' ? 'WASM' : 'DEMO';
    const detail = engine.kind === 'wasm' ? 'Rust engine compiled to WebAssembly' : `Demo engine with canned data (${reason ?? 'no wasm'})`;
    this.topbar.setEngine(label, detail);
    if (engine.kind === 'mock') toast('Running the demo engine', 'warning', 'phdl_engine.wasm was not found, so simulation data is simulated.');
    await this.compileNow();
  }

  private shortcutActions() {
    return {
      compile: () => void this.compileNow(),
      step: (count: number) => this.step(count),
      toggleRun: () => this.toggleRun(),
      reset: () => void this.reset(),
      fit: () => this.schematic.fit(),
      add: () => this.addParts(),
      up: () => this.navigateUp(),
      learn: () => { if (has(this.experience, 'guide')) this.docs.toggle(); },
      help: () => (this.help.isOpen ? this.help.close() : this.help.open()),
      escape: () => this.closeOverlays(),
      vim: () => this.vimActive,
      save: () => this.files.save(),
      open: () => this.files.browse(),
      undo: () => this.undoVisual(),
      newFile: () => void this.files.newProject(),
      rename: () => this.files.menu.startRename(),
      cycleLanguage: () => { if (has(this.experience, 'code')) this.files.cycleLanguage(); },
      togglePane: (pane: PaneName) => this.togglePane(pane),
    };
  }

  private closeOverlays(): boolean {
    if (this.menu.isOpen) {
      this.menu.close();
      return true;
    }
    if (this.schematic.dismiss()) return true;
    const modal = [this.files.browser.modal, this.help, this.settings.modal, this.path.map.modal, this.welcome].find((candidate) => candidate.isOpen);
    if (modal) {
      modal.close();
      return true;
    }
    if (this.docs.isOpen) {
      this.docs.close();
      return true;
    }
    return false;
  }

  private navigateUp(): void {
    const parts = this.schematic.currentPath.split('/').filter(Boolean);
    if (parts.length === 0) return this.openPrevious();
    this.schematic.navigate(parts.slice(0, -1).join('/'));
  }

  private cycleTab(direction: number): void {
    const tabs = tabsOf(this.files.lang);
    const index = tabs.indexOf(this.files.tab);
    this.files.switchTab(tabs[(index + direction + tabs.length) % tabs.length]);
  }

  private languageCommand(name: string): void {
    const lang = (['phdl', 'hdl', 'vhdl'] as Lang[]).find((candidate) => candidate === name.toLowerCase().replace(/^vhd$/, 'vhdl'));
    if (lang) void this.files.switchLanguage(lang);
    else this.files.cycleLanguage();
  }

  private translators(): Translators {
    return {
      design: (from, to, text) => this.translateDesign(from, to, text),
      tests: (from, to, files) => translateTests(from, to, files, portTable(this.design)),
    };
  }

  private async translateDesign(from: Lang, to: Lang, text: string): Promise<Translated> {
    if (!this.engine) return { ok: false, error: { line: 1, col: 1, msg: 'the engine is still loading' } };
    const result = await this.engine.translate(LANG_CODE[from], LANG_CODE[to], text);
    if (!result.ok) return { ok: false, error: result.errors[0] ?? { line: 1, col: 1, msg: 'translation failed' } };
    return { ok: true, texts: { [keysOf('design', to)[0]]: result.text } };
  }

  private onSourceChange(source: string): void {
    this.files.edited(source);
    if (source === this.compiledSource) return;
    this.topbar.setStatus('busy', 'Editing…');
    if (this.compileTimer !== null) clearTimeout(this.compileTimer);
    this.compileTimer = setTimeout(() => void this.compileNow(), COMPILE_DELAY_MS);
  }

  private async compileNow(): Promise<void> {
    if (this.compileTimer !== null) clearTimeout(this.compileTimer);
    this.compileTimer = null;
    if (!this.engine) return;
    const seq = ++this.compileSeq;
    const engine = this.engine;
    this.engineWork = this.engineWork.then(() => this.compileQueued(engine, seq)).catch((error: unknown) => console.error(error));
    await this.engineWork;
  }

  private async compileQueued(engine: Engine, seq: number): Promise<void> {
    if (seq !== this.compileSeq) return;
    if (this.files.tab !== 'design') {
      await this.runTests(engine, seq);
      return;
    }
    const wasRunning = this.running;
    this.compiledSource = this.editor.getSource();
    this.topbar.setStatus('busy', 'Compiling…');
    const result = await this.compileSource(engine);
    if (seq !== this.compileSeq) return;
    this.applyCompile(result);
    if (result.ok) await this.ensureValidPath();
    if (result.ok && this.manual && wasRunning) engine.run(this.speed);
    else this.setRunning(false);
    this.autoRun();
  }

  private async runTests(engine: Engine, seq: number): Promise<void> {
    this.pause();
    this.compiledSource = this.editor.getSource();
    const lang = this.files.lang;
    const suite = parseSuite(lang, this.files.project.files);
    const designSource = suite.design ? this.files.designOf(suite.design) : this.files.project.files[keysOf('design', lang)[0]];
    if (designSource === null) suite.errors.push({ line: suite.designLine, col: 1, msg: `no project named '${suite.design}' in your projects` });
    if (suite.errors.length > 0 || (suite.compareErrors ?? []).length > 0 || designSource === null) {
      this.showTestProblems(suite);
      return;
    }
    this.topbar.setStatus('busy', 'Running tests…');
    const outcome = await runSuite(engine, { lang: LANG_CODE[suite.design ? 'phdl' : lang], source: designSource }, suite, () => seq !== this.compileSeq);
    if (seq !== this.compileSeq) return;
    this.showTestResults(outcome);
  }

  private showTestProblems(suite: TestSuite): void {
    const compare = suite.compareErrors ?? [];
    const total = suite.errors.length + compare.length;
    this.editor.showMessages(this.files.tab === 'compare' ? compare : suite.errors, []);
    this.tabs.setBadge('test', '!', 'error');
    this.statusbar.setProblems(total, 0);
    this.topbar.setStatus('error', plural(total, 'error'));
    const other = this.files.tab === 'compare' ? suite.errors[0] : compare[0];
    if (other) toast(`Problem in ${fileName(this.files.project.name, this.files.tab === 'compare' ? 'tst' : 'cmp')}`, 'warning', `Line ${other.line}: ${other.msg}`);
  }

  private showTestResults(outcome: SuiteResult): void {
    const onCompare = this.files.tab === 'compare';
    const failures = outcome.results.flatMap((result) => {
      if (!result.failure) return [];
      const line = result.step?.kind === 'assert' ? result.step.compareLine : result.test.compareLine;
      return [onCompare ? { ...result.failure, line: line ?? 1 } : result.failure];
    });
    const passes = outcome.results.filter((result) => !result.failure).map((result) => ({ line: (onCompare ? result.test.compareLine : result.test.line) ?? 1, col: 1, msg: `✓ ${result.test.title} passed` }));
    const total = outcome.results.length;
    this.editor.showMessages(failures, [], passes);
    this.statusbar.setProblems(failures.length, 0);
    this.topbar.setStatus(failures.length > 0 ? 'error' : 'ok', `${total - failures.length}/${total} tests passed`);
    this.tabs.setBadge('test', total === 0 ? '' : `${total - failures.length}/${total}`, failures.length > 0 ? 'error' : 'ok');
    if (outcome.last) this.showTestedDesign(outcome.last);
  }

  private showTestedDesign(design: CompileSuccess): void {
    this.design = design;
    this.editor.setChipNames(design.chips.map((chip) => chip.name));
    this.statusbar.setStats(design.stats);
    this.topbar.setSimEnabled(true);
    this.schematic.setStale(null);
    this.schematic.setTopName(design.top);
    this.schematic.setChips(design.chips.map((chip) => chip.name));
    this.syncVisual();
    this.schematic.setSettableInputs(design.inputs.filter((port) => port.name !== design.clock));
    this.schematic.navigate('');
    this.engine?.watch('');
  }

  private compileSource(engine: Engine): Promise<CompileResult> {
    const source = this.editor.getSource();
    const lang = this.files.lang;
    return engine.compileLang(LANG_CODE[lang], source, this.selectedChip(source, lang) ?? '');
  }

  private selectedChip(source: string, lang: Lang): string | null {
    const chosen = this.chipChoice.get(this.files.project.id);
    return chosen && definesChip(source, chosen, lang) ? chosen : defaultChip(source, lang);
  }

  private async ensureValidPath(): Promise<void> {
    const path = this.schematic.currentPath;
    if (path === '' || !this.engine) return;
    const view = await this.engine.view(path);
    if (!view) this.schematic.navigate('');
  }

  private applyCompile(result: CompileResult): void {
    this.compiledOk = result.ok;
    if (!result.ok) {
      const warnings = result.warnings ?? [];
      this.editor.showMessages(result.errors, warnings);
      this.statusbar.setProblems(result.errors.length, warnings.length);
      this.topbar.setStatus('error', plural(result.errors.length, 'error'));
      this.topbar.setSimEnabled(false);
      const first = result.errors[0];
      this.schematic.setStale(first ? `Line ${first.line}: ${first.msg}` : 'Compile failed');
      this.tabs.setBadge('design', plural(result.errors.length, 'error'), 'error');
      this.path.check(LANG_CODE[this.files.lang]);
      return;
    }
    this.design = result;
    this.editor.showMessages([], result.warnings);
    this.editor.setChipNames(result.chips.map((chip) => chip.name));
    this.statusbar.setProblems(0, result.warnings.length);
    this.statusbar.setStats(result.stats);
    const warningText = result.warnings.length > 0 ? ` · ${plural(result.warnings.length, 'warning')}` : '';
    this.topbar.setStatus(result.warnings.length > 0 ? 'warn' : 'ok', `${result.top} · ${formatCount(result.stats.gates)} ${result.stats.gates === 1 ? 'gate' : 'gates'}${warningText}`);
    this.topbar.setSimEnabled(true);
    this.tabs.setBadge('design', '', 'idle');
    this.schematic.setStale(null);
    this.schematic.setTopName(result.top);
    this.schematic.setChips(result.chips.map((chip) => chip.name));
    this.path.compiled(result.top, result.inputs);
    this.schematic.setGuide(this.path.current ? this.path.card : null);
    this.path.check(LANG_CODE[this.files.lang]);
    this.syncVisual();
    this.schematic.setSettableInputs(result.inputs.filter((port) => port.name !== result.clock));
    this.waveform.clear();
    this.engine?.watch(this.schematic.currentPath);
  }

  private onTick(event: TickEvent): void {
    this.topbar.setCycle(event.state.cycle);
    this.showRate(event.hz);
    if (event.view || this.design) this.schematic.setView(event.view);
    this.path.viewed(event.view);
    if (event.history) this.waveform.append(event.history);
  }

  private setRunning(running: boolean): void {
    this.running = running;
    this.topbar.setRunning(running);
    document.body.classList.toggle('is-running', running);
    this.showRate(0);
  }

  private showRate(hz: number): void {
    if (!this.running) this.topbar.setHz('—', false);
    else if (hz > 0) this.topbar.setHz(formatHz(hz), true);
    else this.topbar.setHz(speedLabel(this.manual ? this.speed : 'max'), false);
  }

  private step(count: number): void {
    if (!this.engine || !this.design || !has(this.experience, 'runControls')) return;
    this.setManual(true);
    this.pause();
    void this.engine.step(count);
  }

  private toggleRun(): void {
    if (!this.engine || !this.design || !has(this.experience, 'runControls')) return;
    this.setManual(true);
    if (this.running) this.engine.pause();
    else this.engine.run(this.speed);
    this.setRunning(!this.running);
  }

  private get manual(): boolean {
    return this.bars.topbar;
  }

  private pause(): void {
    if (!this.running) return;
    this.engine?.pause();
    this.setRunning(false);
  }

  private autoRun(): void {
    const { engine, design } = this;
    if (this.manual || !engine || !design || !this.compiledOk || this.files.tab !== 'design') return;
    if (design.stats.regs + (design.stats.mem_bits ?? 0) === 0) return;
    engine.run(this.path.current || this.experience === 'beginner' ? BEGINNER_HZ : 'max');
    this.setRunning(true);
  }

  private setManual(manual: boolean): void {
    if (manual === this.manual) return;
    this.pause();
    this.setBars({ ...this.bars, topbar: manual });
    this.autoRun();
  }

  private setBars(bars: Bars): void {
    this.bars = bars;
    saveTopbar(bars.topbar);
    saveStatusbar(bars.statusbar);
    this.shell.arrange(this.panes, bars);
    this.menu.setChecked('topbar', bars.topbar);
    this.syncSettings();
  }

  private setSpeed(speed: RunSpeed): void {
    this.speed = speed;
    if (this.running && this.manual) this.engine?.run(speed);
  }

  private togglePane(pane: PaneName): void {
    if (!has(this.experience, pane === 'waveform' ? 'waveform' : 'code')) return;
    const next = withPaneToggled(this.panes, pane);
    if (next === this.panes) toast('One pane stays visible', 'info', 'Show another pane before hiding this one.');
    this.setPanes(next);
  }

  private setPanes(visibility: PaneVisibility): void {
    this.panes = visibility;
    savePanes(visibility);
    this.shell.arrange(visibility, this.bars);
    for (const pane of PANE_NAMES) this.menu.setChecked(paneEntryId(pane), visibility[pane]);
  }

  private setLargeTerminals(enabled: boolean): void {
    this.largeTerminals = enabled;
    saveLargeTerminals(enabled);
    this.schematic.setLargeTerminals(enabled);
    this.syncSettings();
  }

  private setWireValues(values: WireValues): void {
    this.wireValues = values;
    saveWireValues(values);
    this.schematic.setWireValues(values);
    this.syncSettings();
  }

  private get vimActive(): boolean {
    return this.vimEnabled && has(this.experience, 'vim');
  }

  private menuActions(): MenuActions {
    return {
      path: () => void this.path.open(),
      projects: () => this.files.browse(),
      share: () => void this.share(),
      togglePane: (pane) => this.togglePane(pane),
      toggleTopbar: () => this.setManual(!this.manual),
      fit: () => this.schematic.fit(),
      add: () => this.addParts(),
      guide: () => this.docs.toggle(),
      settings: () => this.settings.modal.open(),
    };
  }

  private createPath(): PathController {
    return new PathController({
      progress: loadProgress(),
      save: saveProgress,
      checker: () => (this.checkEngine ??= startEngine(WASM_URL).then(({ engine }) => engine)),
      projectId: () => this.files.project.id,
      source: () => this.editor.getSource(),
      openProject: (id, source) => this.files.openPath(id, 'nand-to-computer', source),
      showChip: (chip, source) => this.showPuzzle(chip, source),
      setInput: (name, hex, width) => void this.engine?.setInput(name, hex, width),
      freeBuild: () => void this.files.newProject().then(() => toast('Double-click an empty spot to add parts', 'info')),
    });
  }

  private showPuzzle(chip: string, source: string): void {
    this.editor.replaceSource(source, false);
    this.openChip(chip);
  }

  private chooseExperience(level: Experience): void {
    this.setExperience(level);
    if (level === 'beginner') void this.path.open();
    else this.schematic.focus();
  }

  private setExperience(level: Experience): void {
    this.experience = level;
    saveExperience(level);
    this.pause();
    this.applyExperience(allowedWorkspace(level, { panes: this.panes, bars: this.bars }));
    void this.compileNow();
  }

  private applyExperience({ panes, bars }: { panes: PaneVisibility; bars: Bars }): void {
    this.menu.setSections(menuSections(this.menuActions(), this.experience));
    showNeeded(this.help.root, this.experience);
    document.body.dataset.experience = this.experience;
    this.editor.setVim(this.vimActive);
    this.setPanes(panes);
    this.setBars(bars);
    this.syncVisual();
  }

  private syncSettings(): void {
    this.settings.update({
      experience: this.experience,
      largeTerminals: this.largeTerminals,
      visual: this.visualEnabled,
      vim: this.vimEnabled,
      statusbar: this.bars.statusbar,
      wireValues: this.wireValues,
    });
  }

  private async reset(): Promise<void> {
    if (!this.engine || !this.design) return;
    if (this.manual) this.pause();
    this.waveform.clear();
    await this.engine.reset();
    toast('Simulation reset', 'info');
  }

  private loadDocument(opened: Opened): void {
    this.compiledSource = '';
    this.openedFrom = [];
    this.path.leave();
    this.schematic.setGuide(null);
    if (opened.tab !== 'design' && !this.panes.code && has(this.experience, 'code')) this.setPanes({ ...this.panes, code: true });
    this.editor.loadDocument(opened.text, MODE_OF[opened.key]);
    this.syncTabs();
    this.schematic.navigate('');
    void this.compileNow();
  }

  private loadExample(example: Example): void {
    this.docs.close();
    void this.files.openCopy(`${example.id.replace(/^\d+[-_]/, '')}.phdl`, example.source, example.title);
  }

  private trySnippet(code: string): void {
    this.docs.close();
    void this.files.openScratch('snippet.phdl', code);
  }

  private onSchematicNavigate(path: string): void {
    this.engine?.watch(path);
  }

  private openBlock(chip: string, path: string): void {
    const parent = this.design?.top;
    const info = this.design?.chips.find((candidate) => candidate.name === chip);
    if (!parent || !info || !runsAlone(info) || !definesChip(this.editor.getSource(), chip, this.files.lang)) return this.schematic.navigate(path);
    const trail = [...this.openedFrom, parent];
    this.openChip(chip);
    this.openedFrom = trail;
  }

  private openPrevious(): void {
    const earlier = this.openedFrom.slice(0, -1);
    const previous = this.openedFrom.at(-1);
    if (!previous) return;
    if (definesChip(this.editor.getSource(), previous, this.files.lang)) this.openChip(previous);
    this.openedFrom = earlier;
  }

  private openChip(name: string): void {
    this.openedFrom = [];
    this.chipChoice.set(this.files.project.id, name);
    this.schematic.navigate('');
    if (this.files.tab !== 'design') this.files.switchTab('design');
    else void this.compileNow();
  }

  private setVisual(enabled: boolean): void {
    this.visualEnabled = enabled;
    saveVisual(enabled);
    this.syncSettings();
    this.syncVisual();
  }

  private undoVisual(): void {
    if (!this.editor.undo()) toast('Nothing to undo', 'info');
  }

  private addParts(): void {
    if (!this.panes.schematic) this.setPanes({ ...this.panes, schematic: true });
    if (!this.schematic.openTools()) toast('Visual editing is off', 'info', 'Turn it on in Settings.');
  }

  private syncVisual(): void {
    const chips = (this.design?.chips ?? []).map((chip) => ({ name: chip.name, inputs: chip.inputs.length }));
    const level = this.path.current;
    const editing = this.visualEnabled || level !== null || !has(this.experience, 'visualToggle');
    const parts = { gates: level?.gates ?? null, chips: level?.chips ?? null, widths: has(this.experience, 'widths') };
    this.schematic.setVisual(editing && this.files.tab === 'design' && this.design !== null, chips, parts);
  }

  private onVisualAdd(item: PaletteItem, chip: string): void {
    if (item.kind === 'input') this.applyVisualEdit(chip, (source) => addInput(source, chip, item.width));
    else if (item.kind === 'output') this.applyVisualEdit(chip, (source) => addOutput(source, chip, item.width));
    else if (item.kind === 'block') this.applyVisualEdit(chip, (source) => addBlock(source, chip, item.name));
    else this.applyVisualEdit(chip, (source) => addPart(source, chip, item.callee, item.args));
  }

  private onVisualConnect(from: string | null, target: ConnectTarget | null, chip: string, width: number): void {
    if (!from) {
      toast('This signal has no name yet', 'warning', 'Give it a name in the code first, e.g. x = a & b.');
      return;
    }
    if (!target) {
      toast('Can\'t connect to this input', 'warning', 'It belongs to an expression without a name; edit it in the code.');
      return;
    }
    this.applyVisualEdit(chip, (source) => connect(source, chip, from, target, width));
  }

  private onVisualMove(from: ConnectTarget | null, to: ConnectTarget | null, chip: string, width: number): void {
    if (!from) {
      toast('Can\'t move this connection', 'warning', 'It ends in an expression without a name; edit it in the code.');
      return;
    }
    if (to) this.applyVisualEdit(chip, (source) => moveConnection(source, chip, from, to, width));
    else this.applyVisualEdit(chip, (source) => disconnect(source, chip, from));
  }

  private onVisualDelete(target: RemoveTarget | null, chip: string): void {
    if (!target) {
      toast('Can\'t delete this block', 'warning', 'It has no name in the code (an inline expression or a loop instance); remove it there.');
      return;
    }
    if (this.path.current && target.kind !== 'part') {
      toast('This one stays', 'info', 'Inputs and outputs are part of the puzzle.');
      return;
    }
    this.applyVisualEdit(chip, (source) => remove(source, chip, target));
  }

  private applyVisualEdit(chip: string, change: (source: string) => EditResult): void {
    if (this.files.tab !== 'design' || !this.design?.chips.some((candidate) => candidate.name === chip)) return;
    void this.applyEdit(change);
  }

  private createChip(typed: string): void {
    if (this.files.tab !== 'design') this.files.switchTab('design');
    void this.applyEdit((source) => addChip(source, typed), blockName(typed));
  }

  private refuseEdit(detail: string): void {
    toast('Can\'t change that visually', 'warning', detail);
    this.syncVisual();
  }

  private openCreated(name: string | undefined): void {
    const lang = this.files.lang;
    const created = name && [name, `My${name}`].find((candidate) => definesChip(this.editor.getSource(), candidate, lang));
    if (!created) return;
    this.chipChoice.set(this.files.project.id, created);
    this.schematic.navigate('');
  }

  private async applyEdit(change: (source: string) => EditResult, created?: string): Promise<void> {
    if (this.files.lang !== 'phdl') return this.applyTranslatedEdit(this.files.lang, change, created);
    const result = change(this.editor.getSource());
    if (!result.ok) return this.refuseEdit(result.error);
    this.editor.replaceSource(result.source);
    this.openCreated(created);
    void this.compileNow();
  }

  private async applyTranslatedEdit(lang: Lang, change: (source: string) => EditResult, created?: string): Promise<void> {
    const text = this.editor.getSource();
    const phdl = await this.translateDesign(lang, 'phdl', text);
    if (!phdl.ok) return this.refuseEdit(`Translating to phdl failed: line ${phdl.error.line}: ${phdl.error.msg}`);
    const edited = change(phdl.texts.phdl ?? '');
    if (!edited.ok) return this.refuseEdit(edited.error);
    const phdlSource = withoutSpareWires(edited.source);
    const back = await this.translateDesign('phdl', lang, phdlSource);
    if (!back.ok) return this.refuseEdit(`Translating back failed: line ${back.error.line}: ${back.error.msg}`);
    if (this.editor.getSource() !== text) return;
    this.editor.replaceSource(back.texts[keysOf('design', lang)[0]] ?? text);
    this.files.replaceProject(withGenerated(this.files.project, 'design', 'phdl', { phdl: phdlSource }));
    this.openCreated(created);
    void this.compileNow();
  }

  private setVim(enabled: boolean): void {
    this.vimEnabled = enabled;
    saveVim(enabled);
    this.editor.setVim(this.vimActive);
    this.syncSettings();
  }

  private syncTabNames(): void {
    const lang = this.files.lang;
    const name = (tab: EditorTab) => fileName(this.files.project.name, tabKey(lang, tab));
    this.tabs.setNames({ design: name('design'), test: name('test'), compare: name('compare') });
  }

  private syncTabs(): void {
    this.syncTabNames();
    this.tabs.setTabs(tabsOf(this.files.lang));
    this.tabs.setLang(this.files.lang);
    this.tabs.setActive(this.files.tab);
    this.syncVisual();
    this.tabs.setBadge(this.files.tab === 'design' ? 'test' : 'design', '', 'idle');
  }

  private async share(): Promise<void> {
    const lang = this.files.lang;
    const url = await shareUrl(this.files.project.files[keysOf('design', lang)[0]], lang);
    try {
      await navigator.clipboard.writeText(url);
      toast('Share link copied', 'success', `${formatCount(url.length)} characters · opens as a new file for whoever follows it`);
    } catch {
      history.replaceState(null, '', url);
      toast('Share link ready', 'info', 'Copy it from the address bar.');
    }
  }

  private setBenchBusy(busy: boolean): void {
    this.benchBusy = busy;
    this.menu.setDisabled('benchmark', busy);
    if (busy) toast('Running benchmark…', 'info');
  }

  private async benchmark(): Promise<void> {
    if (!this.engine || !this.design || this.benchBusy) return;
    this.pause();
    this.setBenchBusy(true);
    const cycles = Math.max(1000, Math.round(2_000_000 / Math.max(1, this.design.stats.gates)) * 50);
    const result = await this.engine.bench(cycles);
    this.setBenchBusy(false);
    this.autoRun();
    const seconds = Math.max(result.ms, 0.01) / 1000;
    toast(`${formatHz(result.cycles / seconds)} · ${formatCount(Math.round(result.gate_evals / seconds))} gate evals/s`, 'success', `${formatCount(result.cycles)} cycles in ${result.ms.toFixed(1)} ms`);
  }
}

export function sharedDesign(): Promise<SharedDesign | null> {
  return sharedFromHash(window.location.hash);
}

