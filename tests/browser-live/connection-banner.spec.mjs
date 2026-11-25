// Fix notes 2026-11-24 G10: a banner across the HMS when the connection is down or slow, removed
// when it is back.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle } from './roles-lib.mjs';

test('connection banner: offline, slow, then gone when the connection is back', async ({ page, context }) => {
  test.skip(!hasCredentials('RECEPTION'), 'reception login not configured');
  test.setTimeout(180_000);
  await login(page, 'RECEPTION');
  await page.goto('/patients'); await settle(page);
  const banner = page.locator('.connection-banner');
  await expect(banner).toHaveCount(0);

  await context.setOffline(true);
  await expect(banner).toContainText('No internet connection', { timeout: 10_000 });
  await context.setOffline(false);
  await expect(banner).toHaveCount(0, { timeout: 30_000 });

  // A request that hangs: "slow" after 8 s, gone once it answers.
  let release;
  const held = new Promise((done) => { release = done; });
  await page.route('**/api/v1/patients/search**', async (route) => { await held; await route.continue(); });
  await page.route('**/api/v1/patients?**', async (route) => { await held; await route.continue(); });
  await page.getByRole('searchbox').first().fill('TEST-slow');
  await page.getByRole('searchbox').first().press('Enter');
  await expect(banner).toContainText('Connection is slow', { timeout: 20_000 });
  release();
  await expect(banner).toHaveCount(0, { timeout: 30_000 });
});
