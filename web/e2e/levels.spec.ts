import { expect, test } from '@playwright/test';
import { addPart, chooseLevel, openMenu } from './helpers';

const MENU = {
  beginner: ['path', 'projects', 'share', 'fit', 'settings'],
  normal: ['path', 'projects', 'share', 'pane-code', 'pane-schematic', 'pane-waveform', 'topbar', 'fit', 'guide', 'settings'],
  pro: ['projects', 'share', 'pane-code', 'pane-schematic', 'pane-waveform', 'topbar', 'fit', 'guide', 'settings'],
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
    for (const extra of ['.waveform', '.editor-pane', '.topbar']) await expect(page.locator(extra)).toBeHidden();
    await expect(page.locator('.visual-palette')).toBeVisible();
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

test('a part added from the bar can be undone with the keyboard', async ({ page }) => {
  await chooseLevel(page, 'normal');
  const nodes = page.locator('.world .node');
  const before = await nodes.count();
  await addPart(page, 'NAND');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Control+z');
  await expect(nodes).toHaveCount(before);
});
