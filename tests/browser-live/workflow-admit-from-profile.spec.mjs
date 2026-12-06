// Fix notes 2026-11-24 I17-I19: the doctor admits a NEW patient (no visit yet) from the patient profile:
// Admit -> the admission form has the patient and "Start a new inpatient visit now" -> Create admission.
// The visit form (clinical record) shows only clinicians, defaults to In progress, and keeps rare fields
// under "More details". TEST- patient only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, visibleErrors, watch } from './roles-lib.mjs';

test('admit a new patient from the profile; simpler visit form', async ({ page }) => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const patient = await (await apiAs('RECEPTION'))('POST', '/patients', { first_name: `TEST-ADMIT${tag()}`, middle_name: 'Ali', sex_at_birth: 'male', date_of_birth: '1975-07-07' });
  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto(`/patients/${patient.id}`); await settle(page);
  await page.getByRole('link', { name: 'Admit' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(patient.first_name, { timeout: 30_000 });
  const visit = dialog.getByLabel('Visit');
  await expect(visit).toHaveValue('__new_visit__', { timeout: 30_000 });
  const facility = dialog.getByRole('combobox', { name: /^Facility/ });
  await facility.waitFor({ timeout: 15_000 }).catch(() => undefined); // only asked when there is more than one facility
  if (await facility.count()) await facility.selectOption(FACILITY);
  await dialog.getByLabel('Admission source').selectOption('home');
  await expect(dialog.getByLabel('Department', { exact: true })).not.toHaveValue(''); // filled in from the doctor (note 47)
  await dialog.getByRole('button', { name: 'Create admission' }).click();
  await expect(page.getByText('Admission created successfully.')).toBeVisible({ timeout: 45_000 });
  const doctor = await apiAs('DOCTOR');
  const admissions = await doctor('GET', `/admissions?patientId=${patient.id}&page=1&limit=5`);
  expect((admissions.items ?? admissions).length).toBe(1);
  expect(await visibleErrors(page)).toEqual([]);

  // The visit form: clinicians only, searchable; status not asked; rare fields under More details.
  await page.goto(`/clinical/${patient.id}`); await settle(page);
  await page.getByRole('navigation', { name: 'Clinical record sections' }).getByRole('button', { name: 'Encounters' }).click();
  await page.getByRole('button', { name: 'Create encounter' }).first().click();
  const form = page.getByRole('dialog', { name: 'Create encounter' });
  await expect(form.getByLabel(/^Status/)).toHaveCount(0);
  await expect(form.getByText('More details')).toBeVisible();
  // The staff picker (searches the server; clinicians only).
  const clinician = form.getByRole('combobox', { name: 'Attending clinician' });
  await clinician.click(); await clinician.fill('TEST-');
  const options = page.getByRole('listbox', { name: 'Attending clinician' }).getByRole('option');
  await expect(options.first()).toBeVisible({ timeout: 30_000 });
  for (const name of await options.allTextContents()) expect(name).not.toMatch(/Cashier|Billing Officer|Receptionist|Administrator/);
  await clinician.fill('TEST-Doctor');
  await expect.poll(async () => (await options.allTextContents()).length > 0 && (await options.allTextContents()).every((name) => /TEST-Doctor/i.test(name)), { timeout: 30_000 }).toBe(true);
  expect(problems).toEqual([]);
});
