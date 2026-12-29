import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const [, , designPath, chip, clicks = '', shotPath = 'real-app-test.png'] = process.argv;
const appUrl = process.env.APP_URL ?? `http://localhost:${process.env.PORT ?? '5199'}/`;
const encoded = deflateSync(readFileSync(designPath)).toString('base64url');
const profile = mkdtempSync(join(tmpdir(), 'phdl-real-app-test-'));
const browser = spawn('chromium', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => browser.kill('SIGKILL'));
process.on('uncaughtException', (error) => {
  console.error(error.message);
  process.exit(1);
});
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function connect() {
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const debugPort = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
      const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
      const page = targets.find((target) => target.type === 'page');
      if (page) return new WebSocket(page.webSocketDebuggerUrl);
    } catch {}
    await wait(250);
  }
  throw new Error('chromium did not start');
}

const socket = await connect();
await new Promise((done) => socket.addEventListener('open', done));
let nextId = 1;
const pending = new Map();
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (pending.has(message.id)) pending.get(message.id)(message);
});
const send = (method, params = {}) => new Promise((done) => { const id = nextId++; pending.set(id, done); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value;
const terminals = () => evaluate(`[...document.querySelectorAll('.terminal')].map((node) => node.dataset.id + '=' + node.querySelector('.terminal-value').textContent.trim()).join(' ') + ' | cycle ' + document.querySelector('.meter-value')?.textContent`);

function selectorFor(id) {
  return id.startsWith('css:') ? id.slice(4) : `.terminal[data-id="${id}"] .terminal-frame`;
}

async function centerOf(selector) {
  const box = await evaluate(`(() => { const rect = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return rect && [rect.x + rect.width / 2, rect.y + rect.height / 2]; })()`);
  if (!box) throw new Error(`no element ${selector}`);
  return box;
}

async function drag(spec) {
  const [fromSelector, toSelector] = spec.split('=>');
  const from = await centerOf(fromSelector);
  const to = toSelector.startsWith('+') ? toSelector.slice(1).split(':').map((delta, i) => from[i] + Number(delta)) : await centerOf(toSelector);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0], y: from[1] });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from[0], y: from[1], button: 'left', buttons: 1, clickCount: 1 });
  for (let step = 1; step <= 12; step++) {
    const x = from[0] + ((to[0] - from[0]) * step) / 12;
    const y = from[1] + ((to[1] - from[1]) * step) / 12;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
    await wait(16);
  }
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to[0], y: to[1], button: 'left', buttons: 0, clickCount: 1 });
  await wait(1200);
}

const rects = () => evaluate(`[...document.querySelectorAll('.schematic-surface .node')].map((node) => { const rect = node.getBoundingClientRect(); return (node.dataset.id.includes(':') ? node.dataset.id : node.textContent.trim().slice(0, 10)) + '@' + Math.round(rect.x) + ',' + Math.round(rect.y); }).join(' ')`);

async function pressKey(key, modifiers) {
  const code = /^\d$/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`;
  const keyCode = key.toUpperCase().charCodeAt(0);
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, modifiers });
  }
  await wait(600);
}

async function typeText(text) {
  await send('Input.insertText', { text: text.replace(/\\n/g, '\n') });
  await wait(600);
}

async function reload() {
  await send('Page.reload');
  await wait(1000);
  await until(`document.querySelectorAll('.schematic-surface .node').length > 0`, 'schematic after reload');
  await wait(1500);
}

const touch = (type, points) => send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });

async function tap(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'nearest', inline: 'nearest' })`);
  const point = await centerOf(selector);
  await touch('touchStart', [point]);
  await touch('touchEnd', []);
  await wait(500);
}

async function touchDrag(spec) {
  const [fromSelector, toSelector] = spec.split('=>');
  const from = await centerOf(fromSelector);
  const to = toSelector.startsWith('+') ? toSelector.slice(1).split(':').map((delta, i) => from[i] + Number(delta)) : await centerOf(toSelector);
  await touch('touchStart', [from]);
  for (let step = 1; step <= 12; step++) {
    await touch('touchMove', [from.map((start, i) => start + ((to[i] - start) * step) / 12)]);
    await wait(16);
  }
  await touch('touchEnd', []);
  await wait(1200);
}

async function pinch(factor) {
  const [x, y] = await centerOf('.schematic-surface');
  const fingers = (gap) => [[x - gap, y], [x + gap, y]];
  await touch('touchStart', fingers(60).slice(0, 1));
  await touch('touchStart', fingers(60));
  for (let step = 1; step <= 10; step++) await touch('touchMove', fingers(60 * (1 + ((factor - 1) * step) / 10)));
  await touch('touchEnd', []);
  await wait(400);
}

async function click(id) {
  if (id.startsWith('tap:')) return tap(id.slice(4));
  if (id.startsWith('touchdrag:')) return touchDrag(id.slice(10));
  if (id.startsWith('pinch:')) return pinch(Number(id.slice(6)));
  if (id.startsWith('wait:')) return wait(Number(id.slice(5)));
  if (id.startsWith('drag:')) return drag(id.slice(5));
  if (id === 'rects') return console.log('  rects:', await rects());
  if (id.startsWith('eval:')) return console.log('  eval:', JSON.stringify(await evaluate(id.slice(5))));
  if (id.startsWith('ctrl+')) return pressKey(id.slice(5), 2);
  if (id.startsWith('alt+')) return pressKey(id.slice(4), 1);
  if (id === 'reload') return reload();
  if (id.startsWith('type:')) return typeText(id.slice(5));
  const box = await evaluate(`(() => { const rect = document.querySelector(${JSON.stringify(selectorFor(id))})?.getBoundingClientRect(); return rect && [rect.x + rect.width / 2, rect.y + rect.height / 2]; })()`);
  if (!box) throw new Error(`no terminal ${id}`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: box[0], y: box[1], button: 'left', clickCount: 1 });
  }
  await wait(600);
}

const [viewWidth, viewHeight] = (process.env.VIEWPORT ?? '1600x1000').split('x').map(Number);
await send('Emulation.setDeviceMetricsOverride', { width: viewWidth, height: viewHeight, deviceScaleFactor: 1, mobile: false });
if (process.env.TOUCH) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.enable');
const preset = process.env.PRESET_STORAGE ? readFileSync(process.env.PRESET_STORAGE, 'utf8') : '{}';
await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (!localStorage.getItem('phdl.experience.v1') && !${Boolean(process.env.FIRST_VISIT)}) localStorage.setItem('phdl.experience.v1', '${process.env.LEVEL ?? 'normal'}'); if (!sessionStorage.getItem('preset')) { sessionStorage.setItem('preset', '1'); for (const [key, value] of Object.entries(${preset})) localStorage.setItem(key, value); }` });
await send('Page.navigate', { url: process.env.NO_SHARE ? appUrl : `${appUrl}#code=${encoded}` });
async function until(expression, label) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await evaluate(expression)) return;
    await wait(250);
  }
  throw new Error(`timed out waiting for ${label}`);
}

if (chip === '-') await until(`document.body.classList.contains('is-ready')`, 'app');
else {
  await until(`!!document.querySelector('.chip-select option[value=${JSON.stringify(chip)}]')`, `chip ${chip}`);
  await evaluate(`(() => { const select = document.querySelector('.chip-select'); select.value = ${JSON.stringify(chip)}; select.dispatchEvent(new Event('change')); })()`);
  await until(`document.querySelector('.chip-select')?.value === ${JSON.stringify(chip)} && document.querySelectorAll('.terminal').length > 0`, 'schematic');
}
await wait(800);
console.log('start:', await terminals());
for (const id of clicks.split(',').filter(Boolean)) {
  await click(id);
  console.log(`${id}:`, await terminals());
}
const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(shotPath, Buffer.from(shot.result.data, 'base64'));
console.log('screenshot:', shotPath);
await send('Browser.close');
browser.kill();
process.exit(0);
