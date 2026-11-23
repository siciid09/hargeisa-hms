// C11: the Wards, Rooms & Beds page shows a bed board: every ward and bed, free or occupied,
// with the patient name and bed clickable.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, visibleErrors, watch } from './roles-lib.mjs';

test('bed board lists wards and beds with clickable occupants', async ({ page }, testInfo) => {
  test.skip(!hasCredentials('ADMIN'), 'TEST- logins not configured');
  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/locations'); await settle(page);
  // Use the first facility that has beds (the main hospital may have none yet).
  const facility = page.getByRole('combobox', { name: 'Facility' });
  for (const value of await facility.locator('option').evaluateAll((options) => options.map((o) => o.value))) {
    await facility.selectOption(value); await settle(page);
    if (await page.getByRole('region', { name: 'Bed board' }).locator('[data-bed-state]').count()) break;
  }
  const board = page.getByRole('region', { name: 'Bed board' });
  await expect(board.getByRole('heading', { name: 'Bed board' })).toBeVisible();
  await expect(board.getByText(/\d+ of \d+ beds occupied · \d+ free/)).toBeVisible();
  const beds = board.locator('[data-bed-state]');
  await expect(beds.first()).toBeVisible();
  const occupied = board.locator('[data-bed-state="occupied"]');
  if (await occupied.count()) {
    const first = occupied.first();
    await expect(first.getByRole('link').filter({ hasText: /^Bed / })).toHaveAttribute('href', /^\/admissions\//);
    await expect(first.locator('a[href^="/patients/"]')).toHaveCount(1);
  }
  await board.getByRole('button', { name: 'Free' }).click();
  await expect(board.locator('[data-bed-state="occupied"]')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('bed-board.png'), fullPage: false });
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});
