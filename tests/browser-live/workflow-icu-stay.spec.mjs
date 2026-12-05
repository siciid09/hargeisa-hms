// Manual test guide walk (2026-11-25): the doctor starts an ICU stay for an admitted TEST- patient
// (New ICU stay), then admits them to ICU. Needs the TEST-ICU unit and beds (tests/browser-live/_walk/icu-setup).
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('ICU: new ICU stay for an admitted patient, then Admit to ICU', async ({ page }) => {
  test.skip(!['DOCTOR', 'RECEPTION', 'ADMIN'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(300_000);
  const units = await (await apiAs('ADMIN'))('GET', '/icu-units?page=1&limit=50');
  const unit = (units.items ?? units).find((u) => u.code === 'TEST-ICU');
  test.skip(!unit, 'TEST-ICU unit not set up');
  const { patient, encounter, name } = await testPatientWithVisit('TEST-ICU', 'male', 'inpatient');
  const doctor = await apiAs('DOCTOR');
  await doctor('POST', '/admissions', { patientId: patient.id, encounterId: encounter.id, admittedAt: new Date().toISOString(), admissionReason: 'TEST- ICU guide walk' });

  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto('/icu'); await settle(page);
  await page.getByLabel('ICU unit').selectOption(unit.id);
  await page.getByRole('button', { name: 'New ICU stay' }).click();
  const form = page.getByRole('dialog', { name: 'New ICU stay' });
  await form.getByPlaceholder('Name, MRN or phone').fill(name);
  await page.getByRole('option', { name: new RegExp(name) }).first().click();
  await expect(form).toContainText('Hospital admission');
  const bed = form.getByLabel('ICU bed');
  const free = (await bed.locator('option').allTextContents()).filter((t) => t.startsWith('TEST-ICU'));
  test.skip(!free.length, 'no free TEST-ICU bed'); // a bed is needed before Admit to ICU (note 52)
  await bed.selectOption({ label: free[0] });
  await form.getByLabel('Acuity').selectOption('high');
  await form.getByLabel('Reason for ICU').fill('TEST- respiratory failure');
  await form.getByRole('button', { name: 'Create ICU stay' }).click();
  await expect(page.getByRole('status').filter({ hasText: /ICU stay ICU-\d{8}-\w{4} created/ })).toBeVisible({ timeout: 30_000 });
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText(/Awaiting admission/i);
  await (await row.getByRole('button').count() ? row.getByRole('button').first() : row).click();
  if (process.env.WALK_OUT) await page.screenshot({ path: process.env.WALK_OUT + '/icu-before-admit.png', fullPage: true });
  // Overview tab: Admit to ICU -> Confirm Admit to ICU.
  await page.getByRole('button', { name: 'Admit to ICU', exact: true }).click({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Confirm Admit to ICU' }).click();
  await expect(page.getByText(/admitted/i).first()).toBeVisible({ timeout: 30_000 });
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});
