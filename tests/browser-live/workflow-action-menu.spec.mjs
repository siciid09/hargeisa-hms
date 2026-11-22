// Backlog 2026-11-22 item 9: three-dots and account menus are a modern dropdown: icon + label per
// item, closes on outside click and Esc, and is never cut off by the screen edge.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, visibleErrors, watch } from './roles-lib.mjs';

async function insideViewport(page, locator) {
  const box = await locator.boundingBox();
  const { width, height } = page.viewportSize();
  return box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height;
}

test('staff row menu and account menu behave like a dropdown', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin login not configured');
  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/staff'); await settle(page);

  const triggers = page.getByRole('button', { name: /^More actions for / });
  await expect(triggers.first()).toBeVisible();
  const trigger = triggers.first();
  await trigger.click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'View profile' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Edit staff' })).toBeVisible();
  expect(await menu.locator('svg').count()).toBeGreaterThanOrEqual(2);
  expect(await insideViewport(page, menu)).toBe(true);
  if (process.env.HMS_SHOT_DIR) await page.screenshot({ path: `${process.env.HMS_SHOT_DIR}/staff-menu.png` });

  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // Outside click closes it.
  await trigger.click();
  await expect(menu).toBeVisible();
  await page.mouse.click(5, 300);
  await expect(menu).toHaveCount(0);

  // Near the bottom of a short window the menu opens upwards and stays on screen.
  await page.setViewportSize({ width: 1100, height: 520 });
  const last = triggers.last();
  await last.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 0));
  await last.click();
  await expect(menu).toBeVisible();
  expect(await insideViewport(page, menu)).toBe(true);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 720 });

  // Account menu in the top bar.
  await page.locator('.hospital-header-user').getByRole('button', { name: 'Open account menu' }).click();
  await expect(page.getByRole('menu', { name: 'Account' }).getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
  expect(await insideViewport(page, page.getByRole('menu', { name: 'Account' }))).toBe(true);
  await page.keyboard.press('Escape');

  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
