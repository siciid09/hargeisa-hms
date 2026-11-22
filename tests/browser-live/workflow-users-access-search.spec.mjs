// Backlog 2026-11-22 item 8: Users & Access search box (icon inside), multi-word names, filters.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, visibleErrors, watch } from './roles-lib.mjs';

test('admin finds a TEST user by two name words and clears the filters', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin login not configured');
  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/users-access'); await settle(page);
  const box = page.getByRole('searchbox', { name: 'Search users' });
  await box.fill('test-doctor senior');
  await box.fill('test doctor');
  await expect(page.getByRole('row').filter({ hasText: /test-doctor/i }).first()).toBeVisible();
  if (process.env.HMS_SHOT_DIR) await page.screenshot({ path: `${process.env.HMS_SHOT_DIR}/users-access.png` });
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(box).toHaveValue('');
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
