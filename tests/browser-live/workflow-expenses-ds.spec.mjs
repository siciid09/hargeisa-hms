// Backlog 2026-11-22c item 4a: Expenses on the design system. Search as you type, open an expense,
// send a TEST- draft for approval through the dialog (this was broken by a wrong history event
// name, fixed in the same change). TEST- data only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, visibleErrors, watch } from './roles-lib.mjs';

test('admin finds a TEST- expense, opens it and sends a draft for approval', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin login not configured');
  const admin = await apiAs('ADMIN');
  const description = `TEST- Paper and printer ink ${tag()}`;
  await admin('POST', '/expenses', { category: 'Supplies', amount: '42.00', currency: 'USD', expenseDate: new Date().toISOString().slice(0, 10), description, facilityId: FACILITY });

  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/expenses'); await settle(page);
  await expect(page.getByRole('region', { name: 'Expenses' })).toContainText('Record what the hospital spends');
  await page.getByRole('searchbox', { name: 'Search expenses' }).fill(description);
  const register = page.getByRole('region', { name: 'Expense register' });
  await expect(register.getByRole('row')).toHaveCount(2, { timeout: 30_000 }); // header + the draft
  await register.getByRole('row').nth(1).click();
  const details = page.getByRole('dialog', { name: 'Expense details' }); // a side drawer since design fix 3
  await expect(details).toContainText(description);
  await expect(details).toContainText('Draft');
  await details.getByRole('button', { name: 'Send for approval' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Send for approval' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Sent for approval.' })).toBeVisible();
  await expect(details).toContainText('Waiting for approval');
  await expect(details).toContainText(/submitted/i);
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
