// Backlog 2026-11-22b item 2: Book appointment side panel on the patient page.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('reception books from the patient page: suggested slot, slip, same-day warning, follow-up', async ({ page }) => {
  test.skip(!hasCredentials('RECEPTION'), 'reception login not configured');
  const { patient } = await testPatientWithVisit('TEST-BOOK');
  const problems = watch(page);
  await login(page, 'RECEPTION');
  await page.goto(`/patients/${patient.id}`); await settle(page);
  await page.getByRole('button', { name: 'Book appointment' }).click();
  const panel = page.getByRole('dialog', { name: /TEST-BOOK/ });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(patient.medicalRecordNumber ?? patient.medical_record_number ?? 'MRN');

  const clinic = panel.getByLabel('Clinic');
  if (!(await clinic.inputValue())) await clinic.selectOption({ label: 'Emergency Department' });
  await expect(panel.getByLabel('Doctor')).toHaveValue(''); // Any available
  const doctorOption = await panel.getByLabel('Doctor').locator('option', { hasText: 'TEST-Doctor' }).getAttribute('value');
  await panel.getByLabel('Doctor').selectOption(doctorOption);

  // Calendar: green days have free slots.
  const calendar = panel.getByRole('region', { name: 'Calendar' });
  await expect(calendar.getByRole('button', { name: /free$/ }).first()).toBeVisible({ timeout: 60_000 });

  // Suggested slot → book.
  const suggestions = panel.getByRole('region', { name: 'Suggested slots' }).getByRole('button');
  await expect(suggestions).toHaveCount(3);
  await suggestions.first().click();
  await expect(panel.getByRole('region', { name: 'Chosen time' })).toContainText('TEST-Doctor');
  await panel.getByLabel('Reason').fill('TEST- follow-up visit');
  await panel.getByRole('button', { name: 'Book', exact: true }).click();
  const slip = panel.getByRole('region', { name: 'Appointment slip' });
  await expect(slip).toContainText('Appointment booked');
  await expect(slip).toContainText(/APT-[0-9A-F]{8}/);
  await expect(panel.getByRole('button', { name: 'Print slip' })).toBeVisible();
  if (process.env.HMS_SHOT_DIR) await page.screenshot({ path: `${process.env.HMS_SHOT_DIR}/booking-slip.png` });

  // Second booking: the same-day warning appears.
  await panel.getByRole('button', { name: 'Book another' }).click();
  await panel.getByRole('region', { name: 'Suggested slots' }).getByRole('button').first().click();
  await expect(panel.getByRole('alert').filter({ hasText: 'Already booked that day' })).toBeVisible();

  // Follow-up: in 1 week selects a day at least 7 days ahead.
  await panel.getByRole('button', { name: 'In 1 week' }).click();
  await expect(panel.getByRole('region', { name: 'Free times' })).toBeVisible();
  if (process.env.HMS_SHOT_DIR) await page.screenshot({ path: `${process.env.HMS_SHOT_DIR}/booking-panel.png` });
  await panel.getByRole('button', { name: 'Close booking panel' }).click();
  await expect(panel).toHaveCount(0);

  // The booked appointment shows on the patient page.
  await expect(page.locator('#appointments')).toContainText('TEST-Doctor');
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
