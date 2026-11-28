// Owner decisions 2026-11-25 (migrations 20261202-03): the lab technician works in Blood Bank:
// picks the facility and registers a TEST- donor.
import { test, expect } from '@playwright/test';
import { FACILITY, hasCredentials, login, settle, tag, visibleErrors, watch } from './roles-lib.mjs';

test('lab technician registers a TEST- blood donor', async ({ page }) => {
  test.skip(!hasCredentials('LAB'), 'lab login not configured');
  test.setTimeout(180_000);
  const t = tag();
  const problems = watch(page);
  await login(page, 'LAB');
  await page.goto('/blood-bank'); await settle(page);
  const facility = page.getByLabel('Facility').first();
  await expect.poll(async () => facility.locator('option').count(), { timeout: 30_000 }).toBeGreaterThan(0);
  await facility.selectOption(FACILITY).catch(() => undefined);
  await page.getByRole('button', { name: 'Donors', exact: true }).first().click(); await settle(page);
  await page.getByRole('button', { name: 'Register donor' }).click();
  const form = page.getByRole('dialog').last();
  await form.getByLabel('Donor number').fill(`TEST-D${t}`).catch(() => undefined);
  await form.getByLabel('Full name').fill(`TEST-Donor ${t}`);
  await form.getByLabel('Sex at birth').selectOption({ index: 1 }).catch(() => undefined);
  await form.getByLabel('Date of birth').first().fill('01/01/1990').catch(() => undefined);
  await form.getByLabel('Phone').fill('+252 63 400 4444');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(`TEST-Donor ${t}`).first()).toBeVisible({ timeout: 30_000 });
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});
