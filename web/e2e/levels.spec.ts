import { expect, test } from '@playwright/test';
import { chooseLevel, openMenu } from './helpers';

const MENU = {
  beginner: ['path', 'projects', 'share', 'add', 'fit', 'settings'],
  normal: ['path', 'projects', 'share', 'pane-code', 'pane-schematic', 'pane-waveform', 'topbar', 'add', 'fit', 'guide', 'settings'],
  pro: ['projects', 'share', 'pane-code', 'pane-schematic', 'pane-waveform', 'topbar', 'add', 'fit', 'guide', 'settings'],
} as const;

for (const level of ['beginner', 'normal', 'pro'] as const) {
  test(`${level}: the menu and settings show only what fits the level`, async ({ page }) => {
    await chooseLevel(page, level);
    await openMenu(page);
    expect(await page.locator('.app-menu-list [data-entry]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-entry')))).toEqual(MENU[level]);
    await page.locator('[data-entry="settings"]').click();
    const settings = page.locator('.settings-card');
    await expect(settings).toBeVisible();
    await expect(settings.getByLabel('Vim keys')).toBeVisible({ visible: level === 'pro' });
    await expect(settings.getByLabel('Visual editing')).toBeVisible({ visible: level !== 'beginner' });
    for (const extra of ['.waveform', '.editor-pane', '.topbar', '.statusbar']) await expect(page.locator(extra)).toBeHidden();
  });
}

test('the level can be changed in the settings and is remembered', async ({ page }) => {
  await chooseLevel(page, 'beginner');
  await page.keyboard.press('Alt+3');
  await expect(page.locator('.waveform')).toBeHidden();
  await openMenu(page);
  await page.locator('[data-entry="settings"]').click();
  await page.locator('.settings-card').getByText('Pro', { exact: true }).click();
  await expect(page.locator('.waveform')).toBeHidden();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+3');
  await expect(page.locator('.waveform')).toBeVisible();
  await page.reload();
  await expect(page.locator('.waveform')).toBeVisible();
  await expect(page.locator('.welcome-card')).toBeHidden();
});

test('nothing sticks out of the screen', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.welcome-choice').first()).toBeVisible();
  const overflow = () => page.evaluate(() => [...document.querySelectorAll('.welcome-card, .settings-card, .path-card, .visual-palette, .app-menu-list')].filter((element) => {
    const box = element.getBoundingClientRect();
    return getComputedStyle(element).visibility === 'visible' && box.width > 0 && (box.left < 0 || box.right > window.innerWidth + 1 || box.bottom > window.innerHeight + 1);
  }).map((element) => element.className));
  expect(await overflow()).toEqual([]);
  await page.locator('.welcome-choice[data-level="beginner"]').click();
  await expect(page.locator('.path-card')).toBeVisible();
  await openMenu(page);
  expect(await overflow()).toEqual([]);
  await page.locator('[data-entry="settings"]').click();
  expect(await overflow()).toEqual([]);
});

test('parts open on an empty spot, land there, and can be undone', async ({ page, isMobile }) => {
  await chooseLevel(page, 'normal');
  const tools = page.locator('.visual-palette');
  const nodes = page.locator('.world .node');
  const surface = page.locator('.schematic-surface');
  const before = await nodes.count();
  await expect(tools).toBeHidden();
  const box = (await surface.boundingBox())!;
  const spot = { x: Math.round(box.width * 0.4), y: Math.round(box.height * 0.8) };
  await surface.dblclick({ position: spot });
  await expect(tools).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(tools).toBeHidden();
  await surface.click({ position: spot, button: isMobile ? 'left' : 'right', clickCount: isMobile ? 2 : 1 });
  await tools.getByRole('button', { name: 'NAND', exact: true }).click();
  await expect(tools).toBeHidden();
  await expect(nodes).toHaveCount(before + 1);
  const added = (await nodes.filter({ hasText: 'nand1' }).boundingBox())!;
  expect(Math.abs(added.x - box.x - spot.x)).toBeLessThan(25);
  expect(Math.abs(added.y - box.y - spot.y)).toBeLessThan(25);
  await page.keyboard.press('Control+z');
  await expect(nodes).toHaveCount(before);
});
