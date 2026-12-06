// The last three staff lists that were plain dropdowns (clinical handovers, attending clinician,
// queue doctor) now use the one searchable staff picker. TEST- data only.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag, watch } from './roles-lib.mjs';

test('a clinical handover is sent to a colleague found by typing; the check-in doctor is searched the same way', async ({ page }) => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const reception = await apiAs('RECEPTION');
  const name = `TEST-Hand${tag()}`;
  const patient = await reception('POST', '/patients', { first_name: name, middle_name: 'Ali', last_name: 'Hassan', sex_at_birth: 'male', date_of_birth: '1990-01-01', date_of_birth_estimated: true });
  const problems = watch(page);

  await login(page, 'DOCTOR');
  await page.goto('/clinical-handovers'); await settle(page);
  await page.getByRole('button', { name: /^(Send|New) (a )?(clinical )?handover/i }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Send a clinical handover' });
  await dialog.getByPlaceholder('Search by name, phone or MRN').fill(name);
  await dialog.getByRole('button', { name: new RegExp(name) }).click();
  await dialog.getByRole('button', { name: 'Send handover' }).click();
  await expect(dialog.getByText('Choose who receives the handover.')).toBeVisible();
  const to = dialog.getByRole('combobox', { name: 'Receiving staff' });
  await to.click(); await to.fill('TEST-Nurse');
  const option = page.getByRole('listbox', { name: 'Receiving staff' }).getByRole('option').first();
  await expect(option).toContainText(/TEST-Nurse/i, { timeout: 30_000 });
  await option.click();
  await dialog.getByLabel('Situation').fill('TEST handover: stable, review bloods at 18:00.');
  await dialog.getByRole('button', { name: 'Send handover' }).click();
  await expect(page.getByText('Handover sent.')).toBeVisible({ timeout: 30_000 });

  // The patient record's own handover form uses the same picker.
  await page.goto(`/clinical/${patient.id}`); await settle(page);
  await page.getByRole('navigation', { name: 'Clinical record sections' }).getByRole('button', { name: 'Handovers' }).click();
  await page.getByRole('button', { name: 'New handover' }).click();
  const form2 = page.getByRole('dialog', { name: 'Create clinical handover' });
  const to2 = form2.getByRole('combobox', { name: 'Receiving staff' });
  await to2.click(); await to2.fill('TEST-Midwife');
  await expect(page.getByRole('listbox', { name: 'Receiving staff' }).getByRole('option').first()).toContainText(/TEST-Midwife/i, { timeout: 30_000 });
  await form2.getByRole('button', { name: /Cancel|Close/ }).first().click();

  // Check-in at a clinic queue: "Doctor" is the same picker; empty means the next available doctor.
  await login(page, 'RECEPTION');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'My Queue', exact: true }).click(); await settle(page);
  const queue = page.getByRole('combobox', { name: 'Queue', exact: true });
  await expect(queue.locator('option', { hasText: 'TEST-OPD Clinic' })).toHaveCount(1, { timeout: 30_000 });
  await queue.selectOption({ label: (await queue.locator('option', { hasText: 'TEST-OPD Clinic' }).innerText()).trim() });
  await page.getByRole('button', { name: 'Check in patient' }).click();
  const form = page.getByRole('form', { name: 'Check in patient' });
  const doctor = form.getByRole('combobox', { name: 'Doctor' });
  await expect(doctor).toHaveValue('');
  await doctor.click(); await doctor.fill('TEST-Doctor');
  const found = page.getByRole('listbox', { name: 'Doctor' }).getByRole('option');
  await expect(found.first()).toContainText(/TEST-Doctor/i, { timeout: 30_000 });
  for (const text of await found.allTextContents()) expect(text).not.toMatch(/Receptionist|Cashier|Billing Officer/);
  expect(problems).toEqual([]);
});
