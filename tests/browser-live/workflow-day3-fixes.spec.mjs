// Fixes found while walking hand-test Day 3 (2026-12-07). TEST- data only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, watch } from './roles-lib.mjs';

test('blood bank: the row Actions menu is whole and on top; the unit form speaks plainly', async ({ page }) => {
  test.skip(!hasCredentials('LAB'), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const lab = await apiAs('LAB');
  await lab('POST', `/blood-workflow/donors?facilityId=${FACILITY}`, { fullName: `TEST-Donor ${tag()}`, sexAtBirth: 'male', dateOfBirth: '1990-01-01' });
  const problems = watch(page);
  await login(page, 'LAB');
  await page.goto('/blood-bank'); await settle(page);
  await page.getByLabel('Facility').first().selectOption(FACILITY); await settle(page);
  await page.getByRole('navigation', { name: 'Blood Bank sections' }).getByRole('button', { name: 'Donors', exact: true }).click(); await settle(page);
  await page.getByRole('button', { name: /^Actions for/ }).first().click();
  // Before: the menu sat under the sticky Actions column of the next rows and was cut off on the right.
  for (const item of await page.getByRole('menuitem').all()) {
    await expect(item).toBeInViewport({ ratio: 1 });
    const onTop = await item.evaluate((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return el === hit || el.contains(hit); });
    expect(onTop).toBe(true);
  }
  await page.getByRole('menuitem', { name: 'Eligibility' }).click(); // the middle of an item is clickable
  await expect(page.getByRole('dialog').last()).toBeVisible();
  await page.getByRole('dialog').last().getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('navigation', { name: 'Blood Bank sections' }).getByRole('button', { name: 'Donations & testing' }).click(); await settle(page);
  const donations = page.getByRole('button', { name: /^Actions for/ });
  if (await donations.count()) {
    await donations.first().click();
    await page.getByRole('menuitem', { name: 'Create unit' }).click();
    const form = page.getByRole('dialog').last();
    await expect(form.getByLabel('ABO group').locator('option', { hasText: 'AB' })).toHaveText('AB');
    await expect(form.getByLabel('RhD result').locator('option')).toContainText(['Positive', 'Negative']);
    await expect(form.getByText('Storage location ID')).toHaveCount(0);
    await form.getByRole('button', { name: 'Cancel' }).click();
  }
  // The Rh column says Positive / Negative, not Yes / No.
  await page.getByRole('navigation', { name: 'Blood Bank sections' }).getByRole('button', { name: 'Stock', exact: true }).click(); await settle(page);
  const unitRow = page.getByRole('row').filter({ hasText: /BU-\d{4}-\d{5}/ }).first();
  if (await unitRow.count()) await expect(unitRow).toContainText(/Positive|Negative/);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});

test('appointments: declining an app request says "Decline request", not "Cancel appointment"', async ({ page }) => {
  test.skip(!['RECEPTION', 'PATIENTAPP'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const reception = await apiAs('RECEPTION');
  const app = await apiAs('PATIENTAPP');
  const before = await app('GET', '/patients/me/health').catch(() => null);
  if (before?.patientId) await reception('POST', `/patients/${before.patientId}/app-link/unlink`, { reason: 'TEST- clean start' });
  const patient = await reception('POST', '/patients', { first_name: `TEST-DEC${tag()}`, last_name: 'Patient', sex_at_birth: 'female', date_of_birth: '1990-04-04' });
  const { code } = await reception('POST', `/patients/${patient.id}/app-link/code`, {});
  await app('POST', '/patients/me/link', { code });
  try {
    const from = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date(Date.now() + 86400000));
    let asked = null;
    for (const c of (await app('GET', '/patients/me/booking-options')).filter((x) => /TEST/i.test(`${x.name} ${x.facility}`))) {
      const slot = (await app('GET', `/patients/me/free-slots?departmentId=${c.id}&from=${from}&days=7`)).days.flatMap((d) => d.slots)[0];
      if (slot) { asked = await app('POST', '/patients/me/appointment-requests', { departmentId: c.id, providerStaffId: slot.providerStaffId, start: slot.start }); break; }
    }
    test.skip(!asked, 'no TEST clinic with a free time');
    const problems = watch(page);
    await login(page, 'RECEPTION');
    await page.goto(`/appointments?open=${asked.id}`); await settle(page);
    await page.getByRole('button', { name: 'Decline request' }).click({ timeout: 30_000 });
    const dialog = page.getByRole('dialog').last();
    await expect(dialog.getByRole('heading', { name: 'Decline request' })).toBeVisible();
    await expect(dialog.getByText('Reason for declining')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Go back' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel appointment' })).toHaveCount(0);
    await dialog.getByLabel(/Reason for declining/).fill('TEST- doctor away');
    await dialog.getByRole('button', { name: 'Decline request' }).click();
    await expect.poll(async () => (await app('GET', '/patients/me/appointments')).find((a) => a.id === asked.id)?.status, { timeout: 30_000 }).toBe('cancelled');
    expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
  } finally {
    await reception('POST', `/patients/${patient.id}/app-link/unlink`, { reason: 'TEST- test finished' }).catch(() => undefined);
  }
});

test('medical gas: Facilities / Maintenance can choose a gas when adding a service', async ({ page }) => {
  test.skip(!['ADMIN', 'FACILITIES'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(180_000);
  const admin = await apiAs('ADMIN');
  const t = tag();
  const gas = await admin('POST', '/gas-types', { code: `TEST-O2-${t}`, name: `TEST-Oxygen ${t}`, unit: 'L', active: true });
  try {
    const problems = watch(page);
    await login(page, 'FACILITIES');
    await page.goto('/medical-gas'); await settle(page);
    await page.locator('select').filter({ has: page.locator(`option[value="${FACILITY}"]`) }).first().selectOption(FACILITY); await settle(page);
    await page.getByRole('region', { name: 'Setup steps' }).getByRole('button', { name: /Gases & services/ }).click();
    await expect(page.getByRole('form', { name: 'Add a service' }).getByRole('combobox', { name: 'Gas', exact: true }).locator('option', { hasText: `TEST-Oxygen ${t}` })).toHaveCount(1, { timeout: 30_000 });
    expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
  } finally {
    await admin('PATCH', `/gas-types/${gas.id}`, { active: false }).catch(() => undefined);
  }
});
