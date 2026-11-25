// Fix notes 2026-11-24 G11: the patient profile's Radiology, Consents and Documents sections stop
// after 20 s and offer Retry instead of "Loading…" forever. TEST- patient only.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag } from './roles-lib.mjs';

test('patient profile sections never load forever', async ({ page }) => {
  test.skip(!['ADMIN', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(180_000);
  const patient = await (await apiAs('RECEPTION'))('POST', '/patients', { first_name: `TEST-SLOWPROFILE${tag()}`, sex_at_birth: 'male', date_of_birth: '1980-01-01' });
  await login(page, 'ADMIN');
  for (const path of ['**/api/v1/patients/*/consents', '**/api/v1/patients/*/documents?**', '**/api/v1/imaging-orders?**']) await page.route(path, () => {}); // never answer
  await page.goto(`/patients/${patient.id}`); await settle(page);
  await expect(page.getByText('Loading consents…')).toBeVisible();
  await expect(page.getByText('This is taking too long to load').first()).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText('Loading consents…')).toHaveCount(0);
  await expect(page.getByText('Loading documents…')).toHaveCount(0);
  await expect(page.getByText('Loading Radiology history…')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  for (let i = 0; i < 5 && await page.getByRole('button', { name: 'Retry' }).count(); i++) await page.getByRole('button', { name: 'Retry' }).first().click();
  await expect(page.getByText('This is taking too long to load')).toHaveCount(0, { timeout: 30_000 });
});
