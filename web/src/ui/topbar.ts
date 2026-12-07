import { el, icon } from '../util/dom';
import { ICONS, LOGO_MARK } from './icons';
import { DEFAULT_SPEED_INDEX, SPEED_STEPS, speedLabel } from './speed';
import type { Example } from '../app/examples';
import type { RunSpeed } from '../engine/types';

export const GITHUB_URL = 'https://github.com/leonard-roepcke/phdl';

export interface TopbarCallbacks {
  onExample(example: Example): void;
  onStep(): void;
  onToggleRun(): void;
  onReset(): void;
  onSpeed(speed: RunSpeed): void;
  onShare(): void;
  onLearn(): void;
  onHelp(): void;
}

export interface Topbar {
  root: HTMLElement;
  setExampleTitle(title: string): void;
  setStatus(tone: 'idle' | 'busy' | 'ok' | 'warn' | 'error', text: string): void;
  setRunning(running: boolean): void;
  setCycle(cycle: number): void;
  setHz(text: string, active: boolean): void;
  setEngine(kind: string, detail: string): void;
  setSimEnabled(enabled: boolean): void;
}

function examplePicker(examples: Example[], callbacks: TopbarCallbacks): { root: HTMLElement; label: HTMLElement } {
  const label = el('span', { class: 'picker-label', text: examples[0]?.title ?? 'Examples' });
  const menu = el('div', { class: 'menu picker-menu', attrs: { role: 'menu' } }, [
    el('div', { class: 'menu-heading', text: `Examples · ${examples.length}` }),
    ...examples.map((example) =>
      el('button', { class: 'menu-item', attrs: { role: 'menuitem' }, on: { click: () => { close(); callbacks.onExample(example); } } }, [
        el('span', { class: 'menu-item-title' }, [icon(ICONS.file), el('span', { text: example.title })]),
        example.description ? el('span', { class: 'menu-item-detail', text: example.description }) : null,
      ]),
    ),
  ]);
  const trigger = el('button', { class: 'picker-trigger', title: 'Load an example' }, [icon(ICONS.file), label, icon(ICONS.chevronDown, 'icon chevron')]);
  const root = el('div', { class: 'picker' }, [trigger, menu]);
  const close = () => root.classList.remove('is-open');
  trigger.addEventListener('click', () => root.classList.toggle('is-open'));
  document.addEventListener('pointerdown', (event) => {
    if (!root.contains(event.target as Node)) close();
  });
  return { root, label };
}

function speedControl(callbacks: TopbarCallbacks): HTMLElement {
  const value = el('span', { class: 'speed-value', text: speedLabel(SPEED_STEPS[DEFAULT_SPEED_INDEX]) });
  const slider = el('input', {
    class: 'speed-slider',
    title: 'Simulation speed',
    attrs: { type: 'range', min: '0', max: String(SPEED_STEPS.length - 1), step: '1', value: String(DEFAULT_SPEED_INDEX), 'aria-label': 'Speed' },
  });
  const sync = () => {
    const speed = SPEED_STEPS[Number(slider.value)];
    value.textContent = speedLabel(speed);
    value.classList.toggle('is-max', speed === 'max');
    slider.style.setProperty('--fill', `${(Number(slider.value) / (SPEED_STEPS.length - 1)) * 100}%`);
    callbacks.onSpeed(speed);
  };
  slider.addEventListener('input', sync);
  queueMicrotask(sync);
  return el('div', { class: 'speed' }, [icon(ICONS.gauge), slider, value]);
}

export function createTopbar(examples: Example[], callbacks: TopbarCallbacks): Topbar {
  const picker = examplePicker(examples, callbacks);
  const statusDot = el('span', { class: 'status-dot' });
  const statusText = el('span', { class: 'status-text', text: 'Starting…' });
  const status = el('div', { class: 'status-pill is-busy' }, [statusDot, statusText]);
  const runButton = el('button', { class: 'run-button', title: 'Run / pause (R)', on: { click: callbacks.onToggleRun } }, [icon(ICONS.play), el('span', { class: 'run-label', text: 'Run' })]);
  const stepButton = el('button', { class: 'icon-button', title: 'Step one cycle (Space)', on: { click: callbacks.onStep } }, [icon(ICONS.step)]);
  const resetButton = el('button', { class: 'icon-button', title: 'Reset (Shift+R)', on: { click: callbacks.onReset } }, [icon(ICONS.reset)]);
  const cycleValue = el('span', { class: 'meter-value', text: '0' });
  const hzValue = el('span', { class: 'meter-value', text: '—' });
  const engineBadge = el('span', { class: 'engine-badge', text: '…' });
  const transport = el('div', { class: 'transport' }, [
    resetButton,
    stepButton,
    runButton,
    speedControl(callbacks),
    el('div', { class: 'meters' }, [
      el('div', { class: 'meter' }, [el('span', { class: 'meter-label', text: 'Cycle' }), cycleValue]),
      el('div', { class: 'meter meter-hz' }, [el('span', { class: 'meter-label', text: 'Rate' }), hzValue]),
    ]),
  ]);
  const root = el('header', { class: 'topbar' }, [
    el('div', { class: 'topbar-left' }, [
      el('a', { class: 'brand', attrs: { href: './', 'aria-label': 'phdl home' } }, [el('span', { class: 'logo-mark', html: LOGO_MARK }), el('span', { class: 'brand-name', text: 'phdl' })]),
      el('span', { class: 'divider-v' }),
      picker.root,
      status,
    ]),
    transport,
    el('div', { class: 'topbar-right' }, [
      engineBadge,
      el('button', { class: 'button ghost', title: 'Language reference (L)', on: { click: callbacks.onLearn } }, [icon(ICONS.book), el('span', { class: 'button-label', text: 'Learn' })]),
      el('button', { class: 'button ghost', title: 'Copy a share link', on: { click: callbacks.onShare } }, [icon(ICONS.share), el('span', { class: 'button-label', text: 'Share' })]),
      el('button', { class: 'icon-button', title: 'Keyboard shortcuts (?)', on: { click: callbacks.onHelp } }, [icon(ICONS.keyboard)]),
      el('a', { class: 'icon-button', title: 'phdl on GitHub', attrs: { href: GITHUB_URL, target: '_blank', rel: 'noopener' } }, [icon(ICONS.github)]),
    ]),
  ]);
  return {
    root,
    setExampleTitle: (title) => { picker.label.textContent = title; },
    setStatus(tone, text) {
      status.className = `status-pill is-${tone}`;
      statusText.textContent = text;
    },
    setRunning(running) {
      runButton.classList.toggle('is-running', running);
      runButton.replaceChildren(icon(running ? ICONS.pause : ICONS.play), el('span', { class: 'run-label', text: running ? 'Pause' : 'Run' }));
      hzValue.parentElement?.classList.toggle('is-live', running);
    },
    setCycle: (cycle) => { cycleValue.textContent = cycle.toLocaleString('en-US'); },
    setHz(text, active) {
      hzValue.textContent = text;
      hzValue.classList.toggle('is-dim', !active);
    },
    setEngine(kind, detail) {
      engineBadge.textContent = kind;
      engineBadge.title = detail;
      engineBadge.classList.toggle('is-mock', kind !== 'WASM');
    },
    setSimEnabled(enabled) {
      transport.classList.toggle('is-disabled', !enabled);
    },
  };
}
