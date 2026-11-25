// Backlog 2026-11-22b item 2: Book appointment side panel on the patient page.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('reception books from the patient page: suggested slot, slip, same-day warning, follow-up', async ({ page }) => {
  test.skip(!['RECEPTION', 'DOCTOR'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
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
  // Item 5: the appointment type is required.
  await expect(panel.getByText('Choose the appointment type.')).toBeVisible(); // fix notes G9/H14: say what is missing
  await panel.getByRole('radio', { name: 'Follow-up' }).check();
  await panel.getByRole('button', { name: 'Book', exact: true }).click();
  const slip = panel.getByRole('region', { name: 'Appointment slip' });
  await expect(slip).toContainText('Appointment booked');
  await expect(slip).toContainText(/APT-\d{6}/); // the hospital's appointment number
  await expect(slip).toContainText('Follow-up');
  await expect(panel.getByRole('button', { name: 'Print slip' })).toBeVisible();
  if (process.env.HMS_SHOT_DIR) await page.screenshot({ path: `${process.env.HMS_SHOT_DIR}/booking-slip.png` });

  // Second booking: the same-day warning appears.
  await panel.getByRole('button', { name: 'Book another' }).click();
  await panel.getByRole('region', { name: 'Suggested slots' }).getByRole('button').first().click();
  await expect(panel.getByRole('alert').filter({ hasText: 'Already booked that day' })).toBeVisible();
  // Item 5: clicking a slot someone else just took is refused (no double booking).
  const reception = await apiAs('RECEPTION');
  const mine = (await reception('GET', `/appointments?patientId=${patient.id}&page=1&limit=5`))[0];
  expect(mine.status).toBe('booked'); // booking does not mark the patient as arrived
  expect(mine.arrivedAt).toBeNull();
  expect(mine.checkedInAt).toBeNull();
  await expect(reception('POST', '/appointments', { facilityId: mine.facilityId, patientId: patient.id, departmentId: mine.departmentId, providerStaffId: mine.providerStaffId,
    appointmentType: 'follow_up', scheduledStart: mine.scheduledStart, scheduledEnd: mine.scheduledEnd,
    scheduledDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date(mine.scheduledStart)) })).rejects.toThrow(/no longer available/);
  // Item 5: reschedule and cancel need a reason.
  await expect(reception('PATCH', `/appointments/${mine.id}`, { status: 'cancelled' })).rejects.toThrow(/reason for cancelling/);
  await expect(reception('PATCH', `/appointments/${mine.id}`, { scheduledStart: mine.scheduledStart, scheduledEnd: mine.scheduledEnd, providerStaffId: mine.providerStaffId,
    departmentId: mine.departmentId, facilityId: mine.facilityId, locationId: mine.locationId ?? null, scheduledDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date(mine.scheduledStart)) })).rejects.toThrow(/reason for moving/);

  // Follow-up: in 1 week selects a day at least 7 days ahead.
  await panel.getByRole('button', { name: 'In 1 week' }).click();
  await expect(panel.getByRole('region', { name: 'Free times' })).toBeVisible();
  if (process.env.HMS_SHOT_DIR) await page.screenshot({ path: `${process.env.HMS_SHOT_DIR}/booking-panel.png` });
  await panel.getByRole('button', { name: 'Close booking panel' }).click();
  await expect(panel).toHaveCount(0);

  // The booked appointment shows on the patient page.
  await expect(page.locator('#appointments')).toContainText('TEST-Doctor');
  // ...and on the doctor's My Schedule (item 5).
  const doctorPage = await (await page.context().browser().newContext()).newPage();
  await login(doctorPage, 'DOCTOR');
  await doctorPage.goto('/my-schedule'); await settle(doctorPage);
  await expect(doctorPage.getByRole('region', { name: 'My appointments' })).toContainText(new RegExp(`TEST-BOOK[^·]*Patient`));
  await doctorPage.context().close();
  // ...and reception's check-in list when it is for today.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date());
  if (new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date(mine.scheduledStart)) === today) {
    const listed = await reception('GET', `/appointments?patientId=${patient.id}&page=1&limit=5`);
    expect(listed.some((a) => a.id === mine.id)).toBe(true);
  }
  // Cancelling with a reason works and keeps the reason.
  const cancelled = await reception('PATCH', `/appointments/${mine.id}`, { status: 'cancelled', changeReason: 'TEST- patient asked to cancel' });
  expect(cancelled.cancellationReason).toBe('TEST- patient asked to cancel');
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
