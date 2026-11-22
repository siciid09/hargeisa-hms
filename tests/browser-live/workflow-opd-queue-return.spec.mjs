// OPD queue follow-ups (owner request 2026-11-22):
// - priority reasons (Elderly ...) at check-in and "Change priority" with a reason;
// - today's appointments: "Arrived" checks the patient in with the booked doctor;
// - "Return to me after the lab / radiology results": when the lab clicks Done the patient is
//   back in the doctor's queue automatically.
// TEST- patients, TEST- appointment and TEST- queues only.
import { test, expect } from '@playwright/test';
import { FACILITY, TEST_DEPARTMENT, apiAs, hasCredentials, login, settle, staffIdByFirstName, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';
import { allowUnpaid } from './roles-lib.mjs';

async function testQueue(admin, name, servicePoint) {
  const found = (await admin('GET', `/queues?q=${encodeURIComponent(name)}&limit=10`)).find((q) => q.name === name);
  if (found) return found.servicePoint === servicePoint && found.active ? found : admin('PATCH', `/queues/${found.id}`, { servicePoint, active: true });
  return admin('POST', '/queues', { facilityId: FACILITY, name, servicePoint });
}

test('priority reasons, appointment arrival, and lab results back to the doctor', async ({ browser }) => {
  test.skip(!['ADMIN', 'RECEPTION', 'DOCTOR', 'LAB'].every(hasCredentials), 'TEST- logins not configured');
  const admin = await apiAs('ADMIN');
  const opd = await testQueue(admin, 'TEST-OPD Clinic', 'opd');
  const lab = await testQueue(admin, 'TEST-Laboratory', 'laboratory');
  for (const q of [opd, lab]) {
    const board = await admin('GET', `/queues/${q.id}/board`);
    for (const e of board.entries.filter((x) => ['waiting', 'called'].includes(x.status))) await admin('POST', `/queue-entries/${e.id}/actions/no_show`, {});
    for (const e of board.entries.filter((x) => x.status === 'in_service')) await admin('POST', `/queue-entries/${e.id}/actions/complete`, {});
  }
  const doctorStaffId = await staffIdByFirstName('TEST-Doctor');
  const schedules = await admin('GET', `/provider-schedules?staffId=${doctorStaffId}&page=1&limit=50`).catch(() => []);
  if (!schedules.some((s) => s.active !== false && s.departmentId === TEST_DEPARTMENT)) {
    for (let weekday = 0; weekday < 7; weekday += 1) {
      await admin('POST', '/provider-schedules', { staffId: doctorStaffId, departmentId: TEST_DEPARTMENT, weekday, startsTime: '00:00', endsTime: '23:59', slotMinutes: 15, active: true, metadata: { note: 'TEST- schedule for queue walkthrough' } });
    }
  }
  const walkIn = await testPatientWithVisit('TEST-QELD');
  const booked = await testPatientWithVisit('TEST-QAPT');
  // A free 15-minute slot later today (slots start on the quarter hour).
  const slot = 15 * 60000;
  // Stay within today in Hargeisa (UTC+3): late at night a random slot could fall on tomorrow.
  // Local midnight at the end of today's Hargeisa date is 21:00 UTC on that date.
  const endOfDay = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date())}T21:00:00.000Z`).valueOf();
  const slotsLeft = Math.floor((endOfDay - Date.now()) / slot) - 2;
  test.skip(slotsLeft < 1, 'Too late in the day to book a TEST- appointment for today');
  const start = new Date((Math.ceil(Date.now() / slot) + 1 + Math.floor(Math.random() * Math.min(16, slotsLeft))) * slot);
  await (await apiAs('RECEPTION'))('POST', '/appointments', { facilityId: FACILITY, patientId: booked.patient.id, departmentId: TEST_DEPARTMENT, providerStaffId: doctorStaffId,
    appointmentType: 'consultation', reason: 'TEST- follow-up', scheduledStart: start.toISOString(), scheduledEnd: new Date(start.valueOf() + 15 * 60000).toISOString(),
    scheduledDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(start) });

  // Reception: walk-in marked Elderly; booked patient checked in from today's appointments.
  const reception = await (await browser.newContext()).newPage();
  const problems = watch(reception);
  await login(reception, 'RECEPTION');
  await reception.goto(`/queues/work?queue=${opd.id}`); await settle(reception);
  await reception.getByRole('button', { name: 'Check in patient' }).click();
  const checkIn = reception.getByRole('form', { name: 'Check in patient' });
  await checkIn.getByLabel('Patient', { exact: true }).fill(walkIn.name);
  await checkIn.getByRole('button', { name: new RegExp(walkIn.name) }).click();
  await checkIn.getByLabel(/Priority reason/).selectOption('elderly');
  await expect(checkIn.getByText('Counts as Urgent.')).toBeVisible();
  await checkIn.getByRole('button', { name: 'Check in and give ticket' }).click();
  await expect(reception.getByRole('status').filter({ hasText: /checked in — ticket U-\d{3}/ })).toBeVisible();
  const waiting = reception.getByRole('region', { name: 'Waiting' });
  await expect(waiting.locator('li').filter({ hasText: walkIn.name })).toContainText('Elderly');

  await reception.getByRole('button', { name: 'Check in patient' }).click();
  const appointments = reception.getByRole('region', { name: "Today's appointments" });
  await appointments.locator('li').filter({ hasText: booked.name }).getByRole('button', { name: 'Arrived' }).click();
  await expect(reception.getByRole('status').filter({ hasText: 'checked in — ticket R-' })).toBeVisible();
  // Pay first: payment is not part of this test.
  await allowUnpaid('queue_entry', { queueId: opd.id, patientId: walkIn.patient.id });
  await allowUnpaid('queue_entry', { queueId: opd.id, patientId: booked.patient.id });
  const bookedCard = waiting.locator('li').filter({ hasText: booked.name });
  await expect(bookedCard).toContainText('TEST-Doctor');

  // Change priority with a reason; the ticket stays the same.
  await bookedCard.getByRole('button', { name: 'Change priority' }).click();
  await bookedCard.getByRole('form', { name: 'Change priority' }).getByLabel('Reason').selectOption('pregnant');
  await bookedCard.getByRole('button', { name: 'Save priority' }).click();
  await expect(reception.getByRole('status').filter({ hasText: 'is now urgent (Pregnant)' })).toBeVisible();
  await expect(bookedCard).toContainText(/R-\d{3}/);
  await expect(bookedCard).toContainText('Pregnant');
  expect(await visibleErrors(reception)).toEqual([]);

  // Doctor: call the walk-in, send to the lab with "return to me".
  const doctor = await (await browser.newContext()).newPage();
  problems.push(...watch(doctor));
  await login(doctor, 'DOCTOR');
  await doctor.goto(`/queues/work?queue=${opd.id}`); await settle(doctor);
  const walkInCard = doctor.getByRole('region', { name: 'Waiting' }).locator('li').filter({ hasText: walkIn.name });
  await walkInCard.getByRole('button', { name: 'Call', exact: true }).click();
  const consult = doctor.getByRole('region', { name: 'In consultation' }).locator('li').filter({ hasText: walkIn.name });
  await consult.getByRole('button', { name: 'Finish consult…' }).click();
  const dialog = doctor.getByRole('dialog', { name: 'Finish consultation' });
  await dialog.getByLabel('Lab tests → laboratory').check();
  await expect(dialog.getByLabel('Return to me after the lab / radiology results')).toBeChecked();
  await dialog.getByRole('button', { name: 'Finish and send' }).click();
  await expect(doctor.getByRole('status')).toContainText('comes back to you after');

  // Lab: Done sends the patient back to the doctor automatically.
  const labPage = await (await browser.newContext()).newPage();
  problems.push(...watch(labPage));
  await login(labPage, 'LAB');
  await labPage.goto(`/queues/work?queue=${lab.id}`); await settle(labPage);
  const labCard = labPage.getByRole('region', { name: 'Waiting' }).locator('li').filter({ hasText: walkIn.name });
  await expect(labCard).toContainText('Back to the doctor when done');
  await labCard.getByRole('button', { name: 'Call', exact: true }).click();
  await labPage.getByRole('region', { name: 'Being served' }).locator('li').filter({ hasText: walkIn.name }).getByRole('button', { name: 'Done' }).click();
  await expect(labPage.getByRole('status')).toContainText('Sent back to the doctor: TEST-OPD Clinic');

  // Doctor sees the patient waiting again, urgent, "Returning with results".
  await doctor.reload(); await settle(doctor);
  const back = doctor.getByRole('region', { name: 'Waiting' }).locator('li').filter({ hasText: walkIn.name });
  await expect(back).toContainText('Returning with results');
  await expect(back).toContainText(/U-\d{3}/);
  expect(await visibleErrors(doctor)).toEqual([]);
  expect(problems).toEqual([]);
});
