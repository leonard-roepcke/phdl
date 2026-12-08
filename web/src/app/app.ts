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
import { createShell, type Shell } from './shell';
import { DEFAULT_EXAMPLE, EXAMPLES, type Example } from './examples';
import { hasSeenWelcome, loadGateDelay, loadLargeTerminals, loadPanes, loadVim, loadVisual, markWelcomeSeen, saveGateDelay, saveLargeTerminals, savePanes, saveVim, saveVisual } from './storage';
import { createAppMenu, type AppMenu } from '../ui/app-menu';
import { menuSections, paneEntryId } from './menu-sections';
import { PANE_NAMES, withPaneToggled, type PaneName, type PaneVisibility } from './pane-visibility';
import { addInput, addOutput, addPart, connect, disconnect, moveConnection, type ConnectTarget, type EditResult } from '../visual/edit';
import { remove, type RemoveTarget } from '../visual/remove';
import type { PaletteItem } from '../visual/palette';
import { FileController } from '../files/controller';
import type { Opened } from '../files/session';
import { shareUrl, sourceFromHash } from './share';
import { bindShortcuts } from './shortcuts';
import { bindPaneNavigation } from './panes';
import { defineVimCommands } from '../editor/vim';
import { parseTests, type TestSuite } from '../testing/parse';
import { isTestFile, testNameOf } from '../files/pairs';
import { createEditorTabs, type EditorTabs } from '../ui/editor-tabs';
import { runSuite, type SuiteResult } from '../testing/runner';
import { testTemplate } from '../testing/template';
import { defaultChip, definesChip, withoutTopDirective, withTopDirective } from './chip-locator';
import { readLayout, withoutLayout, writeLayout } from '../schematic/saved-layout';
import type { Offset } from '../schematic/arrange';

const COMPILE_DELAY_MS = 380;
const WASM_URL = new URL('phdl_engine.wasm', document.baseURI).href;

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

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
  private oscillating = false;
  private readonly files: FileController;
  private readonly chipChoice = new Map<string, string>();
  private readonly tabs: EditorTabs;
  private vimEnabled = loadVim();
  private visualEnabled = loadVisual();
  private gateDelay = loadGateDelay();
  private largeTerminals = loadLargeTerminals();
  private panes: PaneVisibility = loadPanes();
  private benchBusy = false;
  private readonly menu: AppMenu;
  private compiledSource = '';

  constructor(mount: HTMLElement, sharedSource: string | null) {
    this.files = new FileController({ load: (opened) => this.loadDocument(opened), currentSource: () => this.editor.getSource(), testTemplate: (name) => testTemplate(name, this.design) }, DEFAULT_EXAMPLE.source);
    this.menu = createAppMenu(menuSections({
      togglePane: (pane) => this.togglePane(pane),
      toggleLargeTerminals: () => this.setLargeTerminals(!this.largeTerminals),
      toggleGateDelay: () => this.setGateDelay(!this.gateDelay),
      benchmark: () => void this.benchmark(),
      toggleVim: () => this.setVim(!this.vimEnabled),
      toggleVisual: () => this.setVisual(!this.visualEnabled),
      share: () => void this.share(),
      learn: () => this.docs.toggle(),
      help: () => this.help.open(),
    }));
    this.topbar = createTopbar(this.files.menu.root, this.menu.root, {
      onStep: () => this.step(1),
      onToggleRun: () => this.toggleRun(),
      onReset: () => void this.reset(),
      onSpeed: (speed) => this.setSpeed(speed),
    });
    this.tabs = createEditorTabs({ onSelect: (tab) => this.files.switchTab(tab), onRun: () => void this.compileNow() });
    this.statusbar = createStatusbar();
    this.schematic = new SchematicPanel({
      onNavigate: (path) => this.onSchematicNavigate(path),
      onInput: (name, hex, width) => void this.engine?.setInput(name, hex, width),
      onPickChip: (name) => this.openChip(name),
      onVisualAdd: (item, chip) => this.onVisualAdd(item, chip),
      onVisualConnect: (from, target, chip) => this.onVisualConnect(from, target, chip),
      onVisualDelete: (target, chip) => this.onVisualDelete(target, chip),
      onVisualMove: (from, to, chip) => this.onVisualMove(from, to, chip),
      savedLayout: (chip) => (this.files.tab === 'design' ? readLayout(this.editor.getSource(), chip) : null),
      onArrange: (chip, positions) => this.saveLayout(chip, positions),
    });
    this.docs = new DocsDrawer({
      onTry: (code) => this.trySnippet(code),
      onCopied: () => toast('Snippet copied', 'success'),
      onOpenExample: (example) => this.loadExample(example),
    }, EXAMPLES);
    this.help = createModal('help-card', helpContent(() => this.help.close()));
    this.welcome = createWelcome(() => { markWelcomeSeen(); this.editor.focus(); }, () => this.docs.open());
    this.shell = createShell({
      editorHead: this.tabs.root,
      topbar: this.topbar.root,
      schematic: this.schematic.root,
      waveform: this.waveform.root,
      statusbar: this.statusbar.root,
      onHidePane: (pane) => this.togglePane(pane),
    });
    mount.append(this.shell.root, this.docs.root, this.help.root, this.welcome.root, this.files.browser.modal.root);
    const opened = this.files.openInitial(sharedSource);
    this.editor = createEditor({
      parent: this.shell.editorHost,
      initial: opened.source,
      onChange: (source) => this.onSourceChange(source),
      onCompile: () => void this.compileNow(),
      onCursor: (line, col) => this.statusbar.setCursor(line, col),
      onOpenChip: (name) => this.openChip(name),
      onVimMode: (mode) => this.tabs.setVim(mode),
    });
    defineVimCommands({
      save: () => this.files.save(),
      compile: () => void this.compileNow(),
      previousTab: () => this.files.switchTab('design'),
      nextTab: () => this.files.switchTab('test'),
      browse: () => this.files.browse(),
      openChip: (name) => this.design?.chips.some((chip) => chip.name === name) && this.openChip(name),
    });
    this.setVim(this.vimEnabled);
    this.setVisual(this.visualEnabled);
    this.menu.setChecked('gate-delay', this.gateDelay);
    this.setLargeTerminals(this.largeTerminals);
    this.setPanes(this.panes);
    bindPaneNavigation([
      { root: this.shell.editorPane, focus: () => this.editor.focus() },
      { root: this.schematic.root, focus: () => this.schematic.focus() },
      { root: this.waveform.root, focus: () => this.waveform.root.focus() },
    ], () => this.vimEnabled);
    this.syncTabs();
    this.files.bindDropTarget(this.shell.editorHost);
    this.statusbar.setProblems(0, 0);
    this.topbar.setSimEnabled(false);
    bindShortcuts(this.shortcutActions());
    if (!hasSeenWelcome() && !window.location.hash) this.welcome.open();
  }

  async start(): Promise<void> {
    const { engine, reason } = await startEngine(WASM_URL);
    this.engine = engine;
    engine.onTick((event) => this.onTick(event));
    await engine.setGateDelay(this.gateDelay);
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
      up: () => this.navigateUp(),
      learn: () => this.docs.toggle(),
      help: () => (this.help.isOpen ? this.help.close() : this.help.open()),
      escape: () => this.closeOverlays(),
      vim: () => this.vimEnabled,
      save: () => this.files.save(),
      open: () => this.files.browse(),
      newFile: () => void this.files.newFile(),
      rename: () => this.files.menu.startRename(),
      togglePane: (pane: PaneName) => this.togglePane(pane),
    };
  }

  private closeOverlays(): boolean {
    if (this.menu.isOpen) {
      this.menu.close();
      return true;
    }
    if (this.schematic.closePopover()) return true;
    if (this.files.browser.modal.isOpen) {
      this.files.browser.modal.close();
      return true;
    }
    if (this.help.isOpen) {
      this.help.close();
      return true;
    }
    if (this.welcome.isOpen) {
      this.welcome.close();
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
    if (parts.length === 0) return;
    this.schematic.navigate(parts.slice(0, -1).join('/'));
  }

  private saveLayout(chip: string, positions: Map<string, Offset> | null): void {
    if (this.files.tab !== 'design') return;
    const source = this.editor.getSource();
    if (!positions && !readLayout(source, chip)) return;
    const next = writeLayout(source, chip, positions);
    if (next !== source) this.editor.replaceSource(next, false);
  }

  private onSourceChange(source: string): void {
    this.files.edited(source);
    if (withoutLayout(source) === withoutLayout(this.compiledSource)) return;
    this.topbar.setStatus('busy', 'Editing…');
    if (this.compileTimer !== null) clearTimeout(this.compileTimer);
    this.compileTimer = setTimeout(() => void this.compileNow(), COMPILE_DELAY_MS);
  }

  private async compileNow(): Promise<void> {
    if (this.compileTimer !== null) clearTimeout(this.compileTimer);
    this.compileTimer = null;
    if (!this.engine) return;
    const seq = ++this.compileSeq;
    if (isTestFile(this.files.name)) {
      await this.runTests(this.engine, seq);
      return;
    }
    const wasRunning = this.running;
    this.compiledSource = this.editor.getSource();
    this.topbar.setStatus('busy', 'Compiling…');
    const result = await this.compileSource(this.engine);
    if (seq !== this.compileSeq) return;
    this.applyCompile(result);
    if (result.ok) await this.ensureValidPath();
    if (result.ok && wasRunning) this.engine.run(this.speed);
    else this.setRunning(false);
  }

  private async runTests(engine: Engine, seq: number): Promise<void> {
    if (this.running) this.toggleRun();
    const suite = parseTests(this.editor.getSource());
    const designName = suite.design ?? this.files.designName;
    const designSource = this.files.sourceOf(designName);
    if (designSource === null) suite.errors.push({ line: suite.designLine, col: 1, msg: `no file named '${designName}' in your files` });
    if (suite.errors.length > 0 || designSource === null) {
      this.showTestProblems(suite);
      return;
    }
    this.topbar.setStatus('busy', 'Running tests…');
    const outcome = await runSuite(engine, designSource, suite);
    if (seq !== this.compileSeq) return;
    this.showTestResults(outcome);
  }

  private showTestProblems(suite: TestSuite): void {
    this.editor.showMessages(suite.errors, []);
    this.tabs.setBadge('test', '!', 'error');
    this.statusbar.setProblems(suite.errors.length, 0);
    this.topbar.setStatus('error', plural(suite.errors.length, 'error'));
  }

  private showTestResults(outcome: SuiteResult): void {
    const failures = outcome.results.flatMap((result) => (result.failure ? [result.failure] : []));
    const passes = outcome.results.filter((result) => !result.failure).map((result) => ({ line: result.test.line, col: 1, msg: `✓ ${result.test.title} passed` }));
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

  private async compileSource(engine: Engine): Promise<CompileResult> {
    const source = this.editor.getSource();
    const chip = this.selectedChip(source);
    if (!chip) return engine.compile(source);
    return withoutTopDirective(await engine.compile(withTopDirective(source, chip)));
  }

  private selectedChip(source: string): string | null {
    const chosen = this.chipChoice.get(this.files.designName);
    return chosen && definesChip(source, chosen) ? chosen : defaultChip(source);
  }

  private async ensureValidPath(): Promise<void> {
    const path = this.schematic.currentPath;
    if (path === '' || !this.engine) return;
    const view = await this.engine.view(path);
    if (!view) this.schematic.navigate('');
  }

  private applyCompile(result: CompileResult): void {
    if (!result.ok) {
      const warnings = result.warnings ?? [];
      this.editor.showMessages(result.errors, warnings);
      this.statusbar.setProblems(result.errors.length, warnings.length);
      this.topbar.setStatus('error', plural(result.errors.length, 'error'));
      this.topbar.setSimEnabled(false);
      const first = result.errors[0];
      this.schematic.setStale(first ? `Line ${first.line}: ${first.msg}` : 'Compile failed');
      this.tabs.setBadge('design', plural(result.errors.length, 'error'), 'error');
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
    this.syncVisual();
    this.schematic.setSettableInputs(result.inputs.filter((port) => port.name !== result.clock));
    this.waveform.clear();
    this.setOscillating(false);
    this.engine?.watch(this.schematic.currentPath);
  }

  private onTick(event: TickEvent): void {
    this.topbar.setCycle(event.state.cycle);
    this.showRate(event.hz);
    if (event.view || this.design) this.schematic.setView(event.view);
    if (event.history) this.waveform.append(event.history);
    if (this.running && !event.running && event.state.oscillating) this.setRunning(false);
    this.setOscillating(event.state.oscillating);
  }

  private setOscillating(oscillating: boolean): void {
    if (oscillating && !this.oscillating) toast('Circuit is oscillating', 'warning', 'A combinational loop did not settle. The simulation was paused.');
    this.oscillating = oscillating;
    this.statusbar.setOscillating(oscillating);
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
    else this.topbar.setHz(speedLabel(this.speed), false);
  }

  private step(count: number): void {
    if (!this.engine || !this.design) return;
    if (this.running) this.toggleRun();
    void this.engine.step(count);
  }

  private toggleRun(): void {
    if (!this.engine || !this.design) return;
    if (this.running) this.engine.pause();
    else this.engine.run(this.speed);
    this.setRunning(!this.running);
  }

  private setSpeed(speed: RunSpeed): void {
    this.speed = speed;
    if (this.running) this.engine?.run(speed);
  }

  private setGateDelay(enabled: boolean): void {
    this.gateDelay = enabled;
    saveGateDelay(enabled);
    this.menu.setChecked('gate-delay', enabled);
    void this.engine?.setGateDelay(enabled);
  }

  private togglePane(pane: PaneName): void {
    const next = withPaneToggled(this.panes, pane);
    if (next === this.panes) toast('One pane stays visible', 'info', 'Show another pane before hiding this one.');
    this.setPanes(next);
  }

  private setPanes(visibility: PaneVisibility): void {
    this.panes = visibility;
    savePanes(visibility);
    this.shell.setPanes(visibility);
    for (const pane of PANE_NAMES) this.menu.setChecked(paneEntryId(pane), visibility[pane]);
  }

  private setLargeTerminals(enabled: boolean): void {
    this.largeTerminals = enabled;
    saveLargeTerminals(enabled);
    this.schematic.setLargeTerminals(enabled);
    this.menu.setChecked('large-terminals', enabled);
  }

  private async reset(): Promise<void> {
    if (!this.engine || !this.design) return;
    if (this.running) this.toggleRun();
    this.waveform.clear();
    await this.engine.reset();
    this.setOscillating(false);
    toast('Simulation reset', 'info');
  }

  private loadDocument(opened: Opened): void {
    this.editor.loadDocument(opened.source);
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

  private openChip(name: string): void {
    this.chipChoice.set(this.files.designName, name);
    this.schematic.navigate('');
    if (this.files.tab === 'test') this.files.switchTab('design');
    else void this.compileNow();
  }

  private setVisual(enabled: boolean): void {
    this.visualEnabled = enabled;
    saveVisual(enabled);
    this.menu.setChecked('visual', enabled);
    this.syncVisual();
  }

  private syncVisual(): void {
    const chips = (this.design?.chips ?? []).map((chip) => ({ name: chip.name, inputs: chip.inputs.length }));
    this.schematic.setVisual(this.visualEnabled && this.files.tab === 'design' && this.design !== null, chips);
  }

  private onVisualAdd(item: PaletteItem, chip: string): void {
    if (item.kind === 'input') this.applyVisualEdit(chip, (source) => addInput(source, chip));
    else if (item.kind === 'output') this.applyVisualEdit(chip, (source) => addOutput(source, chip));
    else this.applyVisualEdit(chip, (source) => addPart(source, chip, item.callee, item.args));
  }

  private onVisualConnect(from: string | null, target: ConnectTarget | null, chip: string): void {
    if (!from) {
      toast('This signal has no name yet', 'warning', 'Give it a name in the code first, e.g. x = a & b.');
      return;
    }
    if (!target) {
      toast('Can\'t connect to this input', 'warning', 'It belongs to an expression without a name; edit it in the code.');
      return;
    }
    this.applyVisualEdit(chip, (source) => connect(source, chip, from, target));
  }

  private onVisualMove(from: ConnectTarget | null, to: ConnectTarget | null, chip: string): void {
    if (!from) {
      toast('Can\'t move this connection', 'warning', 'It ends in an expression without a name; edit it in the code.');
      return;
    }
    if (to) this.applyVisualEdit(chip, (source) => moveConnection(source, chip, from, to));
    else this.applyVisualEdit(chip, (source) => disconnect(source, chip, from));
  }

  private onVisualDelete(target: RemoveTarget | null, chip: string): void {
    if (!target) {
      toast('Can\'t delete this block', 'warning', 'It has no name in the code (an inline expression or a loop instance); remove it there.');
      return;
    }
    this.applyVisualEdit(chip, (source) => remove(source, chip, target));
  }

  private applyVisualEdit(chip: string, change: (source: string) => EditResult): void {
    if (this.files.tab !== 'design' || !this.design?.chips.some((candidate) => candidate.name === chip)) return;
    const result = change(this.editor.getSource());
    if (!result.ok) {
      toast('Can\'t change that visually', 'warning', result.error);
      return;
    }
    this.editor.replaceSource(result.source);
    void this.compileNow();
  }

  private setVim(enabled: boolean): void {
    this.vimEnabled = enabled;
    saveVim(enabled);
    this.editor.setVim(enabled);
    this.menu.setChecked('vim', enabled);
  }

  private syncTabs(): void {
    this.tabs.setNames(this.files.designName, testNameOf(this.files.designName));
    this.tabs.setActive(this.files.tab);
    this.syncVisual();
    this.tabs.setBadge(this.files.tab === 'test' ? 'design' : 'test', '', 'idle');
  }

  private async share(): Promise<void> {
    const url = await shareUrl(this.editor.getSource());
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
    if (this.running) this.toggleRun();
    this.setBenchBusy(true);
    const cycles = Math.max(1000, Math.round(2_000_000 / Math.max(1, this.design.stats.gates)) * 50);
    const result = await this.engine.bench(cycles);
    this.setBenchBusy(false);
    const seconds = Math.max(result.ms, 0.01) / 1000;
    toast(`${formatHz(result.cycles / seconds)} · ${formatCount(Math.round(result.gate_evals / seconds))} gate evals/s`, 'success', `${formatCount(result.cycles)} cycles in ${result.ms.toFixed(1)} ms`);
  }
}

export function sharedSource(): Promise<string | null> {
  return sourceFromHash(window.location.hash);
}
