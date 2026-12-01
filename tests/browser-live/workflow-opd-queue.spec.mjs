// Backlog 2026-11-21 item 1: OPD "doctor sees the line" flow, end to end in the browser.
// Reception checks a TEST- patient in for the TEST doctor; the doctor calls them with Call next,
// finishes the consult with "pharmacy + lab"; the patient appears in the TEST pharmacy queue,
// where the pharmacist calls and completes them; the visit stays findable by search.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, staffIdByFirstName, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';
import { allowUnpaid } from './roles-lib.mjs';

/** Fixed TEST- queues (found or created) so reruns reuse them. */
async function testQueue(admin, name, servicePoint) {
  const found = (await admin('GET', `/queues?q=${encodeURIComponent(name)}&limit=10`)).find((q) => q.name === name);
  if (found) return found.servicePoint === servicePoint && found.active ? found : admin('PATCH', `/queues/${found.id}`, { servicePoint, active: true });
  return admin('POST', '/queues', { facilityId: FACILITY, name, servicePoint });
}

test('OPD queue: check in, call next, finish with outcomes, pharmacy receives the patient', async ({ browser }, testInfo) => {
  test.skip(!['ADMIN', 'RECEPTION', 'DOCTOR', 'PHARMACY'].every(hasCredentials), 'TEST- logins not configured');
  const admin = await apiAs('ADMIN');
  const opd = await testQueue(admin, 'TEST-OPD Clinic', 'opd');
  const pharmacy = await testQueue(admin, 'TEST-Pharmacy', 'pharmacy');
  await testQueue(admin, 'TEST-Laboratory', 'laboratory');
  // Leftovers from earlier TEST- runs would be called first: close them.
  for (const q of [opd, pharmacy]) {
    const board = await admin('GET', `/queues/${q.id}/board`);
    for (const e of board.entries.filter((x) => ['waiting', 'called'].includes(x.status))) await admin('POST', `/queue-entries/${e.id}/actions/no_show`, {});
    for (const e of board.entries.filter((x) => x.status === 'in_service')) await admin('POST', `/queue-entries/${e.id}/actions/complete`, {});
  }
  const { name, patient: opdPatient } = await testPatientWithVisit('TEST-OPDQ');
  const doctorStaffId = await staffIdByFirstName('TEST-Doctor');

  // 1. Reception checks the patient in for the doctor.
  const receptionPage = await (await browser.newContext()).newPage();
  const problems = watch(receptionPage);
  await login(receptionPage, 'RECEPTION');
  await receptionPage.goto(`/queues/work?queue=${opd.id}`); await settle(receptionPage);
  await receptionPage.getByRole('button', { name: 'Check in patient' }).click();
  const checkIn = receptionPage.getByRole('form', { name: 'Check in patient' });
  await checkIn.getByLabel('Patient').fill(name);
  await checkIn.getByRole('button', { name: new RegExp(name) }).click();
  if (doctorStaffId) await checkIn.getByLabel('Doctor').selectOption(doctorStaffId);
  await checkIn.getByRole('button', { name: 'Check in and give ticket' }).click();
  await expect(receptionPage.getByRole('status').filter({ hasText: /checked in — ticket R-\d{3}/ })).toBeVisible();
  await allowUnpaid('queue_entry', { queueId: opd.id, patientId: opdPatient.id }); // pay first: payment is not part of this test
  expect(await visibleErrors(receptionPage)).toEqual([]);

  // 2. Doctor: My queue -> Call next -> arrived -> Finish consult (pharmacy + lab).
  const doctorPage = await (await browser.newContext()).newPage();
  problems.push(...watch(doctorPage));
  await login(doctorPage, 'DOCTOR');
  await doctorPage.goto(`/queues/work?queue=${opd.id}`); await settle(doctorPage);
  await expect(doctorPage.getByLabel('Only my patients')).toBeChecked();
  await expect(doctorPage.getByRole('region', { name: 'Waiting' }).getByText(name)).toBeVisible();
  await doctorPage.getByRole('button', { name: 'Call next', exact: true }).click();
  await expect(doctorPage.getByRole('status').filter({ hasText: `Called` })).toContainText(name);
  const consult = doctorPage.getByRole('region', { name: 'In consultation' }).locator('li').filter({ hasText: name });
  await consult.getByRole('button', { name: 'Patient arrived' }).click();
  await consult.getByRole('button', { name: 'Finish consult…' }).click();
  const dialog = doctorPage.getByRole('dialog', { name: 'Finish consultation' });
  await dialog.getByLabel('Prescription → pharmacy').check();
  await dialog.getByLabel('Send without a prescription').check(); // asked since hand test note 16
  await dialog.getByLabel('Lab tests → laboratory').check();
  await dialog.getByLabel(/Note for the next station/).fill('TEST- come back with results');
  await doctorPage.screenshot({ path: testInfo.outputPath('finish-dialog.png') });
  await dialog.getByRole('button', { name: 'Finish and send' }).click();
  await expect(doctorPage.getByRole('status').filter({ hasText: /Sent to .*Pharmacy/ })).toBeVisible();
  await expect(doctorPage.getByRole('region', { name: 'Done today' }).getByText(name)).toBeVisible();
  expect(await visibleErrors(doctorPage)).toEqual([]);

  // 3. Pharmacy: the patient is waiting in the pharmacy queue; call and complete.
  const pharmacyPage = await (await browser.newContext()).newPage();
  problems.push(...watch(pharmacyPage));
  await login(pharmacyPage, 'PHARMACY');
  await pharmacyPage.goto(`/queues/work?queue=${pharmacy.id}`); await settle(pharmacyPage);
  const waitingCard = pharmacyPage.getByRole('region', { name: 'Waiting' }).locator('li').filter({ hasText: name });
  await expect(waitingCard).toContainText('TEST- come back with results');
  await waitingCard.getByRole('button', { name: 'Call' }).click();
  const serving = pharmacyPage.getByRole('region', { name: 'Being served' }).locator('li').filter({ hasText: name });
  await serving.getByRole('button', { name: 'Done' }).click();
  await pharmacyPage.getByRole('alertdialog', { name: 'Nothing dispensed' }).getByRole('button', { name: 'Done without medicine' }).click();
  await expect(pharmacyPage.getByRole('region', { name: 'Done today' }).getByText(name)).toBeVisible();
  await pharmacyPage.screenshot({ path: testInfo.outputPath('pharmacy-queue.png'), fullPage: true });

  // 4. Done patients stay findable.
  await doctorPage.getByLabel('Search visits').fill(name);
  await doctorPage.getByRole('region', { name: 'Find a past visit' }).getByRole('button', { name: 'Search' }).click();
  await expect(doctorPage.getByRole('region', { name: 'Find a past visit' }).getByRole('row').filter({ hasText: name })).toContainText('Prescription → pharmacy');
  expect(problems).toEqual([]);
});
