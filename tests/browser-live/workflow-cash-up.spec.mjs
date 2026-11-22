// Backlog 2026-11-22b item 3, step 7: daily cash-up per cashier, split by method. Uses a TEST-
// payment made in this test (cash) so today's report is never empty.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('admin sees today’s cash-up by cashier and method', async ({ page }) => {
  test.skip(!['ADMIN', 'BILLING', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const { patient } = await testPatientWithVisit('TEST-CASH');
  const admin = await apiAs('ADMIN');
  await admin('POST', '/billing/accounts', { patientId: patient.id, currency: 'USD' }).catch(() => {});
  await admin('POST', `/billing/patients/${patient.id}/collect`, { deposit: true, amount: '3.00', paymentMethod: 'cash' });
  const report = await admin('GET', '/billing/cash-up');
  expect(report.scope).toBe('all');
  expect(Number(report.totalsByMethod.cash)).toBeGreaterThanOrEqual(3);

  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.getByRole('link', { name: 'Daily Cash-up' }).first().click(); await settle(page);
  await expect(page.getByRole('heading', { name: 'Daily cash-up' })).toBeVisible();
  const totals = page.getByRole('region', { name: 'Totals' });
  await expect(totals).toContainText('Total received');
  await expect(totals).toContainText('Cash');
  await expect(page.getByRole('region', { name: 'By cashier' }).getByRole('row')).not.toHaveCount(1);
  if (process.env.HMS_SHOT_DIR) await page.screenshot({ path: `${process.env.HMS_SHOT_DIR}/cash-up-${tag()}.png` });
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
