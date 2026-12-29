import { expect, type Page } from '@playwright/test';

export type Level = 'beginner' | 'normal' | 'pro';

export async function chooseLevel(page: Page, level: Level): Promise<void> {
  await page.goto('./');
  await page.locator(`.welcome-choice[data-level="${level}"]`).click();
  await expect(page.locator('.schematic-surface .node').first()).toBeVisible();
}

export async function openMenu(page: Page): Promise<void> {
  await page.locator('.app-menu-trigger').click();
  await expect(page.locator('.app-menu.is-open')).toBeVisible();
}

interface Point {
  x: number;
  y: number;
}

async function settled(page: Page): Promise<void> {
  await expect(page.locator('.status-pill.is-busy')).toHaveCount(0);
  await page.evaluate(async () => {
    const picture = () => [...document.querySelectorAll('.world .node')].map((node) => Object.values(node.getBoundingClientRect().toJSON()).join()).join('|');
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    for (let same = 0, last = ''; same < 5; ) {
      await frame();
      const now = picture();
      same = now === last ? same + 1 : 0;
      last = now;
    }
  });
}

async function portCenter(page: Page, node: string, side: 'in' | 'out', index: number): Promise<Point> {
  const center = await page.evaluate(([label, portSide, at]) => {
    const names = '.terminal-name, .chip-title, .gate-caption, .block-caption';
    const owner = [...document.querySelectorAll('.world .node')].find((candidate) => candidate.querySelector(names)?.textContent === label);
    const box = owner?.querySelectorAll(`.port-${portSide}`)[Number(at)]?.getBoundingClientRect();
    return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
  }, [node, side, index] as const);
  if (!center) throw new Error(`no ${side} port ${index} on ${node}`);
  return center;
}

export async function addPart(page: Page, label: string): Promise<void> {
  const nodes = page.locator('.world .node');
  const before = await nodes.count();
  const palette = page.locator('.visual-palette');
  if (!(await palette.isVisible())) await page.keyboard.press('a');
  await palette.getByRole('button', { name: label, exact: true }).click();
  await expect(nodes).toHaveCount(before + 1);
}

export async function connect(page: Page, from: string, to: string): Promise<void> {
  const [source, output = '0'] = from.split('.');
  const [target, input = '0'] = to.split('.');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await settled(page);
  await page.keyboard.press('f');
  await settled(page);
  const before = await page.evaluate(() => document.querySelector('.cm-content')?.textContent);
  const start = await portCenter(page, source, 'out', Number(output));
  const end = await portCenter(page, target, 'in', Number(input));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2, { steps: 4 });
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => document.querySelector('.cm-content')?.textContent), { message: `wire ${from} to ${to}` }).not.toBe(before);
  await expect(page.locator('.schematic.is-stale')).toHaveCount(0);
}
