import type { CompileResult, CompileSuccess, Engine, RunSpeed, TickEvent } from '../engine/types';
import { startEngine } from '../engine/client';
import { createEditor, type SourceEditor } from '../editor/editor';
import { SchematicPanel } from '../schematic/panel';
import { WaveformPanel } from '../waveform/panel';
import { IoPanel } from '../panels/io-panel';
import { ChipLibrary } from '../panels/chip-library';
import { DocsDrawer } from '../docs/drawer';
import { createTopbar, type Topbar } from '../ui/topbar';
import { createStatusbar, type Statusbar } from '../ui/statusbar';
import { createModal, helpContent, type Modal } from '../ui/modal';
import { createWelcome } from '../ui/welcome';
import { toast } from '../ui/toast';
import { DEFAULT_SPEED_INDEX, SPEED_STEPS, formatCount, formatHz } from '../ui/speed';
import { createShell, type Shell } from './shell';
import { DEFAULT_EXAMPLE, EXAMPLES, type Example } from './examples';
import { hasSeenWelcome, loadSource, markWelcomeSeen, saveSource } from './storage';
import { shareUrl, sourceFromHash } from './share';
import { bindShortcuts } from './shortcuts';

const COMPILE_DELAY_MS = 380;

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function chipLine(source: string, chipName: string): number | null {
  const lines = source.split('\n');
  const pattern = new RegExp(`^\\s*chip\\s+${chipName}\\b`);
  const index = lines.findIndex((line) => pattern.test(line));
  return index >= 0 ? index + 1 : null;
}

export class App {
  private engine: Engine | null = null;
  private readonly editor: SourceEditor;
  private readonly topbar: Topbar;
  private readonly statusbar: Statusbar;
  private readonly schematic: SchematicPanel;
  private readonly waveform = new WaveformPanel();
  private readonly io: IoPanel;
  private readonly library: ChipLibrary;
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

  constructor(mount: HTMLElement, initialSource: string, initialTitle: string) {
    this.topbar = createTopbar(EXAMPLES, {
      onExample: (example) => this.loadExample(example),
      onStep: () => this.step(1),
      onToggleRun: () => this.toggleRun(),
      onReset: () => void this.reset(),
      onSpeed: (speed) => this.setSpeed(speed),
      onShare: () => void this.share(),
      onLearn: () => this.docs.toggle(),
      onHelp: () => this.help.open(),
    });
    this.statusbar = createStatusbar(() => void this.benchmark());
    this.schematic = new SchematicPanel({ onNavigate: (path) => this.engine?.watch(path) });
    this.io = new IoPanel({ onInput: (name, hex, width) => void this.engine?.setInput(name, hex, width) });
    this.library = new ChipLibrary({ onJump: (name) => this.jumpToChip(name) });
    this.docs = new DocsDrawer({
      onTry: (code) => this.trySnippet(code),
      onCopied: () => toast('Snippet copied', 'success'),
    });
    this.help = createModal('help-card', helpContent(() => this.help.close()));
    this.welcome = createWelcome(() => { markWelcomeSeen(); this.editor.focus(); }, () => this.docs.open());
    this.shell = createShell({
      topbar: this.topbar.root,
      schematic: this.schematic.root,
      io: this.io.root,
      library: this.library.root,
      waveform: this.waveform.root,
      statusbar: this.statusbar.root,
    });
    mount.append(this.shell.root, this.docs.root, this.help.root, this.welcome.root);
    this.editor = createEditor({
      parent: this.shell.editorHost,
      initial: initialSource,
      onChange: (source) => this.onSourceChange(source),
      onCompile: () => void this.compileNow(),
      onCursor: (line, col) => this.statusbar.setCursor(line, col),
    });
    this.topbar.setExampleTitle(initialTitle);
    this.statusbar.setProblems(0, 0);
    this.topbar.setSimEnabled(false);
    bindShortcuts(this.shortcutActions());
    if (!hasSeenWelcome() && !window.location.hash) this.welcome.open();
  }

  async start(): Promise<void> {
    const { engine, reason } = await startEngine(new URL('phdl_engine.wasm', document.baseURI).href);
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
      up: () => this.navigateUp(),
      learn: () => this.docs.toggle(),
      help: () => (this.help.isOpen ? this.help.close() : this.help.open()),
      escape: () => this.closeOverlays(),
    };
  }

  private closeOverlays(): boolean {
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

  private onSourceChange(source: string): void {
    saveSource(source);
    this.shell.editorMeta.textContent = 'Saved locally';
    this.topbar.setStatus('busy', 'Editing…');
    if (this.compileTimer !== null) clearTimeout(this.compileTimer);
    this.compileTimer = setTimeout(() => void this.compileNow(), COMPILE_DELAY_MS);
  }

  private async compileNow(): Promise<void> {
    if (this.compileTimer !== null) clearTimeout(this.compileTimer);
    this.compileTimer = null;
    if (!this.engine) return;
    const seq = ++this.compileSeq;
    const wasRunning = this.running;
    this.topbar.setStatus('busy', 'Compiling…');
    const started = performance.now();
    const result = await this.engine.compile(this.editor.getSource());
    if (seq !== this.compileSeq) return;
    this.applyCompile(result, performance.now() - started);
    if (result.ok) await this.ensureValidPath();
    if (result.ok && wasRunning) this.engine.run(this.speed);
    else this.setRunning(false);
  }

  private async ensureValidPath(): Promise<void> {
    const path = this.schematic.currentPath;
    if (path === '' || !this.engine) return;
    const view = await this.engine.view(path);
    if (!view) this.schematic.navigate('');
  }

  private applyCompile(result: CompileResult, elapsedMs: number): void {
    if (!result.ok) {
      const warnings = result.warnings ?? [];
      this.editor.showMessages(result.errors, warnings);
      this.statusbar.setProblems(result.errors.length, warnings.length);
      this.topbar.setStatus('error', plural(result.errors.length, 'error'));
      this.topbar.setSimEnabled(false);
      const first = result.errors[0];
      this.schematic.setStale(first ? `Line ${first.line}: ${first.msg}` : 'Compile failed');
      return;
    }
    this.design = result;
    this.editor.showMessages([], result.warnings);
    this.editor.setChipNames(result.chips.map((chip) => chip.name));
    this.statusbar.setProblems(0, result.warnings.length);
    this.statusbar.setStats(result.stats);
    const warningText = result.warnings.length > 0 ? ` · ${plural(result.warnings.length, 'warning')}` : '';
    this.topbar.setStatus(result.warnings.length > 0 ? 'warn' : 'ok', `${result.top} · ${formatCount(result.stats.gates)} gates${warningText}`);
    this.topbar.setSimEnabled(true);
    this.shell.editorMeta.textContent = `Compiled in ${Math.max(1, Math.round(elapsedMs))} ms`;
    this.schematic.setStale(null);
    this.schematic.setTopName(result.top);
    this.io.setDesign(result);
    this.library.setChips(result.chips, result.top);
    this.waveform.clear();
    this.setOscillating(false);
    this.engine?.watch(this.schematic.currentPath);
  }

  private onTick(event: TickEvent): void {
    this.topbar.setCycle(event.state.cycle);
    this.topbar.setHz(event.running ? formatHz(event.hz) : '—', event.running);
    this.io.update(event.state.values);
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

  private async reset(): Promise<void> {
    if (!this.engine || !this.design) return;
    if (this.running) this.toggleRun();
    this.waveform.clear();
    await this.engine.reset();
    this.setOscillating(false);
    toast('Simulation reset', 'info');
  }

  private loadExample(example: Example): void {
    this.editor.setSource(example.source);
    this.topbar.setExampleTitle(example.title);
    this.schematic.navigate('');
    void this.compileNow();
  }

  private trySnippet(code: string): void {
    this.editor.setSource(code);
    this.topbar.setExampleTitle('Snippet');
    this.schematic.navigate('');
    this.docs.close();
    toast('Snippet loaded', 'success', 'Press Ctrl+Z in the editor to get your previous code back.');
    void this.compileNow();
  }

  private jumpToChip(name: string): void {
    const known = this.design?.chips.find((chip) => chip.name === name)?.line;
    const line = known ?? chipLine(this.editor.getSource(), name);
    if (line !== null) this.editor.revealLine(line);
  }

  private async share(): Promise<void> {
    const url = await shareUrl(this.editor.getSource());
    history.replaceState(null, '', url);
    try {
      await navigator.clipboard.writeText(url);
      toast('Share link copied', 'success', `${formatCount(url.length)} characters · the design lives in the URL`);
    } catch {
      toast('Share link ready', 'info', 'Copy it from the address bar.');
    }
  }

  private async benchmark(): Promise<void> {
    if (!this.engine || !this.design) return;
    if (this.running) this.toggleRun();
    this.statusbar.setBenchBusy(true);
    const cycles = Math.max(1000, Math.round(2_000_000 / Math.max(1, this.design.stats.gates)) * 50);
    const result = await this.engine.bench(cycles);
    this.statusbar.setBenchBusy(false);
    const seconds = Math.max(result.ms, 0.01) / 1000;
    toast(`${formatHz(result.cycles / seconds)} · ${formatCount(Math.round(result.gate_evals / seconds))} gate evals/s`, 'success', `${formatCount(result.cycles)} cycles in ${result.ms.toFixed(1)} ms`);
  }
}

function titleFor(source: string, fallback: string): string {
  return EXAMPLES.find((example) => example.source === source)?.title ?? fallback;
}

export async function initialSource(): Promise<{ source: string; title: string }> {
  const shared = await sourceFromHash(window.location.hash);
  if (shared !== null) return { source: shared, title: titleFor(shared, 'Shared design') };
  const saved = loadSource();
  if (saved !== null) return { source: saved, title: titleFor(saved, 'Your design') };
  return { source: DEFAULT_EXAMPLE.source, title: DEFAULT_EXAMPLE.title };
}
