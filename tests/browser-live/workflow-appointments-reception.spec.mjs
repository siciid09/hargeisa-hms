// Fix notes 2026-11-24 H12-H16, as RECEPTION on the Appointments page:
// - New appointment lists the doctors reception can book (only staff with a clinic schedule; no nurses),
// - the calendar shows real free days, booking works,
// - Reschedule shows only real free slots, needs a reason, saves, and explains what is missing.
// TEST- patient only.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('reception: new appointment and reschedule from the Appointments page', async ({ page }) => {
  test.skip(!['RECEPTION'].every(hasCredentials), 'TEST- login not configured');
  test.setTimeout(300_000);
  const { patient, name } = await testPatientWithVisit('TEST-APPTPG');
  const problems = watch(page);
  await login(page, 'RECEPTION');
  await page.goto('/appointments'); await settle(page);

  await page.getByRole('button', { name: 'New appointment' }).click();
  await page.locator('#patient-search').fill(name);
  await page.getByRole('button', { name: new RegExp(name) }).first().click();
  await page.getByRole('button', { name: 'Continue' }).click();

  const panel = page.getByRole('dialog', { name: new RegExp(name) });
  await expect(panel).toContainText('Book appointment');
  const clinic = panel.getByLabel('Clinic');
  if (!(await clinic.inputValue())) await clinic.selectOption({ label: 'Emergency Department' });
  const doctors = await panel.getByLabel('Doctor').locator('option').allTextContents();
  expect(doctors.some((d) => /TEST-Doctor/.test(d))).toBe(true);
  expect(doctors.some((d) => /Nurse/i.test(d))).toBe(false); // item 16: only staff with a clinic schedule
  const doctorOption = await panel.getByLabel('Doctor').locator('option', { hasText: 'TEST-Doctor' }).getAttribute('value');
  await panel.getByLabel('Doctor').selectOption(doctorOption);
  await expect(panel.getByRole('region', { name: 'Calendar' }).getByRole('button', { name: /free$/ }).first()).toBeVisible({ timeout: 60_000 });
  await panel.getByRole('button', { name: 'Book', exact: true }).click();
  await expect(panel.getByRole('alert').filter({ hasText: 'Choose a free time' })).toBeVisible();
  await panel.getByRole('region', { name: 'Suggested slots' }).getByRole('button').first().click();
  await panel.getByRole('radio', { name: 'First visit' }).check();
  await panel.getByRole('button', { name: 'Book', exact: true }).click();
  await expect(panel.getByRole('region', { name: 'Appointment slip' })).toContainText('Appointment booked');
  await panel.getByRole('button', { name: /Close/ }).first().click();

  // Reschedule the booked appointment: real free slots, reason required.
  const reception = await apiAs('RECEPTION');
  const booked = (await reception('GET', `/appointments?patientId=${patient.id}&page=1&limit=5`))[0];
  await page.goto(`/appointments?open=${booked.id}`); await settle(page);
  await page.getByRole('button', { name: 'Appointment actions' }).click();
  await page.getByRole('menuitem', { name: 'Reschedule' }).click();
  const again = page.getByRole('dialog', { name: new RegExp(name) });
  await expect(again).toContainText('Reschedule appointment');
  const slots = again.getByRole('region', { name: 'Suggested slots' }).getByRole('button');
  await expect(slots.first()).toBeVisible({ timeout: 60_000 });
  await slots.nth(1).click();
  await again.getByRole('button', { name: 'Reschedule', exact: true }).click();
  await expect(again.getByRole('alert').filter({ hasText: 'Write why the appointment is moved' })).toBeVisible();
  await again.getByLabel(/Why is it moved/).fill('TEST- patient asked for another time');
  await again.getByRole('button', { name: 'Reschedule', exact: true }).click();
  await expect(again.getByRole('region', { name: 'Appointment slip' })).toBeVisible({ timeout: 30_000 });
  const moved = await reception('GET', `/appointments/${booked.id}`);
  expect(moved.scheduledStart).not.toBe(booked.scheduledStart);
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});
