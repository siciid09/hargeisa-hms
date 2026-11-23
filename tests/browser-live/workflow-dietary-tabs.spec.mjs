// 2026-11-23: Dietary section tabs stay readable when clicked/selected (hovered, focused and selected).
import { test, expect } from '@playwright/test';
import { contrastProblems, hasCredentials, login, settle } from './roles-lib.mjs';

test('dietary tabs are readable in every state', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin login not configured');
  test.setTimeout(180_000);
  await login(page, 'ADMIN');
  await page.goto('/dietary'); await settle(page, 8_000);
  const nav = page.getByRole('navigation', { name: 'Dietary workspace sections' });
  await expect(nav).toBeVisible({ timeout: 30_000 });
  const names = (await nav.getByRole('button').allInnerTexts()).map((t) => t.trim());
  expect(names.length).toBeGreaterThan(1);
  for (const name of names) {
    const tab = nav.getByRole('button', { name, exact: true });
    await tab.click(); // the pointer stays on it: hover + focus + selected at once
    await expect(tab).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(400); // let the 0.15 s colour fade finish
    expect(await contrastProblems(page, 'nav[aria-label="Dietary workspace sections"]'), `after clicking ${name}`).toEqual([]);
    await page.mouse.move(0, 0); await page.waitForTimeout(400);
    expect(await contrastProblems(page, 'nav[aria-label="Dietary workspace sections"]'), `${name} selected, pointer away`).toEqual([]);
  }
});
