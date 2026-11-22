// Backlog 2026-11-22 item 11: the top-bar Apps button opens colourful module cards showing exactly
// the modules the sidebar shows for the role, with an X close button and a Log out button.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, visibleErrors, watch } from './roles-lib.mjs';

test('pharmacist app menu matches the sidebar, closes with X and Esc, and logs out', async ({ page }) => {
  test.skip(!hasCredentials('PHARMACY'), 'pharmacist login not configured');
  const problems = watch(page);
  await login(page, 'PHARMACY');
  await settle(page);
  const sidebar = (await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link').allInnerTexts()).map((t) => t.trim()).filter(Boolean).sort();

  const apps = page.getByRole('button', { name: 'Apps' });
  await apps.click();
  const dialog = page.getByRole('dialog', { name: 'Your modules' });
  await expect(dialog).toBeVisible();
  const cards = (await dialog.getByRole('link').allInnerTexts()).map((t) => t.trim()).sort();
  expect(cards).toEqual(sidebar);
  expect(cards).toContain('Pharmacy');
  expect(cards).not.toContain('Users & Access');
  if (process.env.HMS_SHOT_DIR) await page.screenshot({ path: `${process.env.HMS_SHOT_DIR}/app-launcher.png` });

  // Quick filter, then the X button.
  await dialog.getByRole('searchbox', { name: 'Find a module' }).fill('pharm');
  await expect(dialog.getByRole('link')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Close app menu' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(apps).toBeFocused();

  // Esc closes; a card opens its module.
  await apps.click(); await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  await apps.click();
  await dialog.getByRole('link', { name: 'My Queue' }).click();
  await page.waitForURL(/\/queues\/work/);
  await expect(dialog).toHaveCount(0);

  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);

  // Log out from the app menu.
  await page.getByRole('button', { name: 'Apps' }).click();
  await page.getByRole('dialog', { name: 'Your modules' }).getByRole('button', { name: 'Log out' }).click();
  await page.waitForURL((url) => !/dashboard|queues/.test(url.pathname));
});
