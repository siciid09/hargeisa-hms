// Backlog 2026-11-21 item 8: ambulance requests record the caller; the fleet has a fuel / trip log
// and an equipment list; crew show phone and licence; the patient-app endpoint refuses accounts
// that are not linked to a patient. Uses a TEST- ambulance in the TEST facility.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, visibleErrors, watch } from './roles-lib.mjs';

test('caller details, fuel log and equipment on a TEST- ambulance', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin smoke login not configured');
  const admin = await apiAs('ADMIN');
  const t = tag();
  const code = `TEST-AMB-${t}`;
  await admin('POST', '/ambulances', { facilityId: FACILITY, ambulanceCode: code, registrationNumber: `TEST-${t}`, vehicleType: 'Type B', oxygenAvailable: true });

  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/transport'); await settle(page);
  await page.locator('#transport-facility').selectOption(FACILITY); await settle(page);

  // New request with caller name and phone.
  await page.getByRole('button', { name: 'New request' }).first().click();
  await page.getByLabel('Reason *').fill(`TEST- road accident ${t}`);
  await page.getByLabel('Caller name').fill('TEST-Caller Hodan');
  await page.getByLabel('Caller phone').fill('+252 63 400 1234');
  await page.getByLabel('Pickup location').fill('TEST- near Hargeisa market');
  await page.getByRole('button', { name: /Create request|Submit request|Save request/ }).click();
  await page.getByRole('navigation', { name: 'Transport workspace sections' }).getByRole('button', { name: 'Requests' }).click();
  const card = page.locator('article').filter({ hasText: `TEST- road accident ${t}` });
  await expect(card).toContainText('Caller: TEST-Caller Hodan');
  await expect(card.getByRole('link', { name: '+252 63 400 1234' })).toHaveAttribute('href', 'tel:+252634001234');

  // Fleet: fuel / trip log and equipment.
  await page.getByRole('navigation', { name: 'Transport workspace sections' }).getByRole('button', { name: 'Fleet' }).click();
  const logs = page.getByRole('region', { name: 'Fuel, trip log and equipment' });
  await logs.getByLabel('Ambulance').selectOption({ label: `${code} · TEST-${t}` });
  const usage = logs.getByRole('form', { name: 'Record fuel or odometer' });
  await usage.getByLabel('Odometer (km)').fill('125400');
  await usage.getByLabel('Fuel added (litres)').fill('40');
  await usage.getByLabel('Reason').fill('TEST- refuel');
  await usage.getByRole('button', { name: 'Save entry' }).click();
  await expect(logs.getByText('125,400 km · 40 litres fuel')).toBeVisible();
  await usage.getByLabel('Odometer (km)').fill('120000');
  await usage.getByRole('button', { name: 'Save entry' }).click();
  await expect(logs.getByRole('alert')).toContainText('cannot go down');

  const add = logs.getByRole('form', { name: 'Add equipment' });
  await add.getByLabel('Item').fill('TEST-Oxygen cylinder');
  await add.getByLabel('Qty').fill('2');
  await add.getByRole('button', { name: 'Add equipment' }).click();
  await expect(logs.getByText('TEST-Oxygen cylinder')).toBeVisible();
  await logs.getByLabel('Condition of TEST-Oxygen cylinder').selectOption('needs_service');
  await expect(logs.getByRole('status')).toContainText('TEST-Oxygen cylinder: Needs service.');

  // Patient-app endpoint: a staff login is not a patient account.
  const res = await page.request.get('/api/v1/patients/me/ambulance-requests', { headers: { Authorization: `Bearer ${await page.evaluate(() => JSON.parse(sessionStorage.getItem('hms-session') || '{}').accessToken)}` } });
  expect(res.status()).toBe(404);
  expect((await res.json()).error.code).toBe('PATIENT_ACCOUNT_NOT_LINKED');

  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});
