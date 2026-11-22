// Backlog 2026-11-22 item 7: Medical Records searches as you type (name, phone in any form, MRN),
// shows patient cards, opens the clinical record and remembers it under "Recently opened".
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, visibleErrors, watch } from './roles-lib.mjs';

const SHOTS = process.env.HMS_SHOT_DIR;

test('doctor finds a patient by phone on Medical Records and reopens it from Recently opened', async ({ page }) => {
  test.skip(!hasCredentials('DOCTOR'), 'doctor login not configured');
  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto('/clinical'); await settle(page);
  await expect(page.getByRole('heading', { name: 'Medical Records' })).toBeVisible();
  const box = page.getByRole('searchbox', { name: /Search patients/ });
  await box.fill('063 412 3456');
  const results = page.getByRole('region', { name: 'Patient search results' });
  const card = results.getByRole('listitem').filter({ hasText: 'MRN-000036' });
  await expect(card).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/medical-records.png`, fullPage: false });
  await box.fill('MRN-000036');
  await expect(results.getByRole('listitem')).toHaveCount(1);
  await card.getByRole('link', { name: /Open clinical record/ }).click();
  await page.waitForURL(/\/clinical\/[0-9a-f-]{36}/);
  await page.goto('/clinical'); await settle(page);
  await expect(page.getByRole('region', { name: 'Recently opened records' }).getByRole('link').filter({ hasText: 'MRN-000036' })).toBeVisible();
  await page.getByRole('searchbox', { name: /Search patients/ }).fill('zzqx-nobody');
  await expect(page.getByText(/No patient matches/)).toBeVisible();
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
