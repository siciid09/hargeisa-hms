// Fix notes 2026-11-24 E17: the reception dashboard stayed on "Loading current data" when a request
// never answered. Now each request has a 20 s limit and one retry, then a clear message and Retry.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle } from './roles-lib.mjs';

test('a dashboard request that never answers ends in a clear message, not endless loading', async ({ page }) => {
  test.skip(!hasCredentials('RECEPTION'), 'reception login not configured');
  test.setTimeout(180_000);
  await login(page, 'RECEPTION');
  let hang = true;
  await page.route('**/api/v1/auth/context', async (route) => { if (hang) return; await route.continue(); }); // never answers
  await page.goto('/dashboard');
  await expect(page.getByRole('alert').filter({ hasText: 'The server is taking too long to answer' })).toBeVisible({ timeout: 90_000 });
  hang = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await settle(page);
  await expect(page.getByText('Loading current data')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: /front desk|overview|workspace/i }).first()).toBeVisible();
});
