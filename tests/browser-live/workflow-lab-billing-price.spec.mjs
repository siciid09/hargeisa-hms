// M9 (owner 2026-11-23): the lab catalog shows the Billing price, read-only. TEST- data only:
// a TEST lab test and its TEST billing service; no real hospital price is touched.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag } from './roles-lib.mjs';

test('lab catalog shows the Billing price of the test and has no price box of its own', async ({ page }) => {
  test.skip(!['ADMIN', 'BILLING', 'LAB'].every(hasCredentials), 'TEST- logins not configured');
  const t = tag();
  const code = `TEST${t}`;
  const admin = await apiAs('ADMIN');
  const created = await admin('POST', '/lab-test-catalog', { code, name: `TEST- Lab price ${t}`, category: 'TEST', price: 99 });
  expect(created.price, 'a price sent to the lab catalog is ignored').toBeNull();
  const billing = await apiAs('BILLING');
  const service = await billing('POST', '/billing/services', { code: `LAB-${code}`, name: `TEST- Lab price ${t}`, category: 'laboratory' });
  await billing('POST', '/billing/pricing', { serviceId: service.id, price: '7.50', currency: 'USD', effectiveFrom: new Date().toISOString().slice(0, 10) });
  const lab = await apiAs('LAB');
  expect((await lab('GET', `/lab-test-catalog/${created.id}`)).price).toBe(7.5);

  await login(page, 'ADMIN');
  await page.goto('/laboratory'); await settle(page);
  await page.getByRole('navigation', { name: 'Laboratory sections' }).getByText('Test catalog').click(); await settle(page);
  const row = page.getByRole('row').filter({ hasText: code });
  await page.getByLabel('Code', { exact: true }).fill(code);
  await settle(page);
  await expect(row).toContainText('US$ 7.50');
  await expect(page.getByRole('columnheader', { name: 'Billing price' })).toBeVisible();
});
