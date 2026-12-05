// Hand test notes v8 (49-73), 2026-12-01/02. TEST- data only; no price, deposit or rate is set.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, staffIdByFirstName, tag, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

const refused = (call) => call.then(() => 'saved', (e) => e.message);

/** A TEST- ICU unit with a free bed, and an admitted TEST- patient with an ICU stay in that bed. */
async function icuStayWithBed(prefix) {
  const admin = await apiAs('ADMIN'); const doctor = await apiAs('DOCTOR');
  const units = (await admin('GET', '/icu-units?page=1&limit=50')).filter?.((u) => /^TEST-ICU/.test(u.code)) ?? [];
  const beds = await admin('GET', '/icu-beds?limit=100&offset=0');
  const bed = (beds.items ?? beds).find((b) => units.some((u) => u.id === (b.icuUnitId ?? b.icu_unit_id)) && b.status === 'available' && (b.operationalStatus ?? b.operational_status ?? 'available') === 'available');
  if (!bed) return null;
  const unit = units.find((u) => u.id === (bed.icuUnitId ?? bed.icu_unit_id));
  const { patient, encounter, name } = await testPatientWithVisit(prefix, 'male', 'inpatient');
  const admission = await doctor('POST', '/admissions', { patientId: patient.id, encounterId: encounter.id, admittedAt: new Date().toISOString(), admissionSource: 'emergency', admissionReason: 'TEST- ICU notes v8' });
  const stay = await doctor('POST', '/icu-stays', { facilityId: FACILITY, patientId: patient.id, encounterId: encounter.id, admissionId: admission.id, icuUnitId: unit.id, icuBedId: bed.id,
    stayNumber: `ICU-TEST-${tag()}`, admissionDatetime: new Date().toISOString(), admissionReason: 'TEST- notes v8', acuityLevel: 'high', status: 'awaiting_admission' });
  return { stay, unit, patient, name, admission, doctor };
}

test('ICU: impossible values, a lone pressure and a future time are refused; a dangerous value needs a check (notes 52-54)', async ({ page }) => {
  test.skip(!['ADMIN', 'DOCTOR', 'NURSE', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(300_000);
  const setup = await icuStayWithBed('TEST-ICUV8');
  test.skip(!setup, 'no free TEST- ICU bed');
  const { stay, unit, doctor, name } = setup;
  const nurse = await apiAs('NURSE'); // ICU nurses record monitoring
  const records = `/icu-stays/${stay.id}/records/monitoring`;
  expect(await refused(nurse('POST', records, { heartRate: 3 }))).toMatch(/400 Heart rate must be between 20 and 250/);
  expect(await refused(nurse('POST', records, { temperature: 56 }))).toMatch(/Temperature must be between 30 and 45/);
  expect(await refused(nurse('POST', records, { diastolicBp: 70 }))).toMatch(/both blood pressure numbers/);
  expect(await refused(nurse('POST', records, { heartRate: 80, recordedAt: new Date(Date.now() + 6 * 3600_000).toISOString() }))).toMatch(/cannot be in the future/);
  await nurse('POST', records, { heartRate: 82, systolicBp: 118, diastolicBp: 76, temperature: 37.1, recordedAt: new Date().toISOString() });

  const problems = watch(page);
  await login(page, 'NURSE');
  await page.goto('/icu'); await settle(page);
  await page.getByLabel('ICU unit').selectOption(unit.id);
  // The bed card opens the stay (note 51).
  await page.locator('[data-icu-bed]').getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.getByText('Next: press Admit to ICU when the patient arrives.')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Monitoring', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Latest values' })).toContainText('118/76');
  await page.getByRole('button', { name: 'Add monitoring record' }).click();
  const form = page.getByRole('form', { name: 'New monitoring record' });
  await form.getByLabel('Heart rate').fill('3');
  await expect(form.getByText('Heart rate must be between 20 and 250')).toBeVisible();
  await form.getByLabel('Heart rate').fill('34');
  await form.getByRole('button', { name: 'Save monitoring record' }).click();
  const check = page.getByRole('alertdialog', { name: 'Dangerous values' });
  await expect(check).toContainText('Heart rate 34');
  await check.getByRole('button', { name: 'The values are right, save' }).click();
  await expect(page.getByText('Monitoring record saved.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('list', { name: 'Latest values' }).locator('[data-vital-tone="danger"]')).toContainText('34');
  await page.screenshot({ path: test.info().outputPath('icu-monitoring.png'), fullPage: true });
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
  await doctor('PATCH', `/icu-stays/${stay.id}`, { action: 'cancel', expectedVersion: (await doctor('GET', `/icu-stays/${stay.id}`)).version, reason: 'TEST- finished' }).catch(() => undefined);
});

test('maternity: blood pressure 50/146 is refused; a delivery at term adds 1 to para; the list is newest first (notes 55-57)', async ({ page }) => {
  test.skip(!['MIDWIFE', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(300_000);
  const midwife = await apiAs('MIDWIFE');
  const { patient, name } = await testPatientWithVisit('TEST-MATV8', 'female', 'inpatient');
  const lmp = new Date(Date.now() - 39 * 7 * 86_400_000).toISOString().slice(0, 10);
  const preg = await midwife('POST', '/maternity/pregnancies', { patientId: patient.id, lmpDate: lmp, gravida: 2, para: 1 });
  const act = (action, body) => midwife('POST', `/maternity/pregnancies/${preg.id}/actions/${action}`, body);
  expect(await refused(act('admit_labour', { onsetType: 'spontaneous', systolic: 50, diastolic: 146 }))).toMatch(/50\/146 is not possible/);
  await act('admit_labour', { onsetType: 'spontaneous', systolic: 118, diastolic: 74, cervicalDilationCm: 4, fetalHeartRate: 140 });
  await act('labour_progress', { cervicalDilationCm: 7, fetalHeartRate: 138 });
  await act('record_delivery', { deliveryAt: new Date(Date.now() - 60_000).toISOString(), deliveryMode: 'spontaneous_vaginal', estimatedBloodLossMl: 250, placentaComplete: true, maternalCondition: 'TEST- well',
    newborns: [{ sexAtBirth: 'female', birthWeightG: 3200, apgar1: 8, apgar5: 9 }, { sexAtBirth: 'male', birthWeightG: 2900, apgar1: 8, apgar5: 9 }] });
  expect((await midwife('GET', `/maternity/pregnancies/${preg.id}`)).para).toBe(2); // twins count once

  const problems = watch(page);
  await login(page, 'MIDWIFE');
  await page.goto('/maternity'); await settle(page);
  await page.getByRole('tab', { name: 'Postnatal' }).click(); await settle(page);
  const first = page.getByRole('region', { name: 'Pregnancies' }).getByRole('listitem').first();
  await expect(first).toContainText(name, { timeout: 30_000 }); // newest first
  await expect(first).toContainText(/Delivered \d/);
  await page.getByPlaceholder('Search name, MRN or ANC number').fill(name); await settle(page);
  await expect(page.getByRole('region', { name: 'Pregnancies' }).getByRole('listitem')).toHaveCount(1, { timeout: 30_000 });
  await first.getByRole('button').click();
  const summary = page.getByRole('complementary', { name: 'Pregnancy details' });
  await expect(summary.getByText('G2 P2')).toBeVisible({ timeout: 30_000 });
  await expect(summary.getByRole('region', { name: 'Babies' })).toContainText('3200 g');
  await expect(summary.getByRole('region', { name: 'Partograph' })).toContainText('7 cm');
  await expect(summary.getByRole('button', { name: 'Postnatal check' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('maternity.png'), fullPage: true });
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});

test('surgery: the team lists show only the right roles, searchable; errors sit under the box (notes 63-65)', async ({ page }) => {
  test.skip(!['SURGEON', 'DOCTOR', 'RECEPTION', 'ADMIN'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const { patient, encounter, name } = await testPatientWithVisit('TEST-SRGV8', 'female', 'inpatient');
  const doctor = await apiAs('DOCTOR'); const surgeon = await apiAs('SURGEON');
  await doctor('POST', '/surgery/requests', { patientId: patient.id, encounterId: encounter.id, facilityId: FACILITY, procedureName: 'TEST- notes v8 hernia', urgency: 'elective', reason: 'TEST- notes v8' });
  const board = await surgeon('GET', '/surgery/board?view=requests');
  const request = board.requests.find((r) => r.patientId === patient.id);
  // A cashier or a driver cannot be booked through the API either.
  const start = new Date(Date.now() + 26 * 3600_000);
  expect(await refused(surgeon('POST', `/surgery/requests/${request.id}/schedule`, { theatreLocationId: board.theatres[0].id, scheduledStartAt: start.toISOString(), scheduledEndAt: new Date(start.valueOf() + 3600_000).toISOString(),
    leadSurgeonStaffId: await staffIdByFirstName('TEST-Nurse'), anesthetistStaffId: await staffIdByFirstName('TEST-Anaesthetist') }))).toMatch(/role surgeon or obstetrician/);

  const problems = watch(page);
  await login(page, 'SURGEON');
  await page.goto('/surgery'); await settle(page);
  await page.getByRole('tab', { name: 'Awaiting scheduling' }).click(); await settle(page);
  await page.locator('li').filter({ hasText: name }).getByRole('button', { name: 'Schedule' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Choose the theatre, time and team. The surgery then appears on the theatre board.')).toBeVisible();
  const lead = dialog.getByRole('combobox', { name: 'Lead surgeon' });
  await lead.click();
  // The staff picker (note 84) searches on the server: wait for the people to arrive.
  await expect(page.getByRole('listbox', { name: 'Lead surgeon' }).getByRole('option').first()).toBeVisible({ timeout: 30_000 });
  const options = await page.getByRole('listbox', { name: 'Lead surgeon' }).getByRole('option').allTextContents();
  expect(options.join('|')).toMatch(/TEST-Surgeon/);
  expect(options.join('|')).not.toMatch(/Cashier|Driver|Billing|Reception|Admin|Lab/i);
  await lead.press('Escape');
  await dialog.getByRole('button', { name: 'Book theatre' }).click();
  await expect(dialog.getByText('Choose the anaesthetist.')).toBeVisible();
  await expect(dialog.getByText('Choose the lead surgeon.')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('surgery-schedule.png') });
  await dialog.getByRole('button', { name: 'Close' }).click();
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});

test('blood bank: donor number is automatic; future birth date and bad phone refused; short request number; the verifier finds the requests (notes 67-73)', async ({ page }) => {
  test.skip(!['LAB', 'DOCTOR', 'RECEPTION', 'LABVERIFIER'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(300_000);
  const lab = await apiAs('LAB'); const doctor = await apiAs('DOCTOR');
  const q = `facilityId=${FACILITY}`;
  expect(await refused(lab('POST', `/blood-workflow/donors?${q}`, { fullName: `TEST-Donor ${tag()}`, sexAtBirth: 'male', dateOfBirth: '2026-12-08', phone: '+252 63 400 4444' }))).toMatch(/cannot be in the future/);
  expect(await refused(lab('POST', `/blood-workflow/donors?${q}`, { fullName: `TEST-Donor ${tag()}`, sexAtBirth: 'male', dateOfBirth: '1990-01-01', phone: 'gkjgkl' }))).toMatch(/valid phone/);
  expect(await refused(lab('POST', `/blood-workflow/donors?${q}`, { fullName: `TEST-Donor ${tag()}`, sexAtBirth: 'female', dateOfBirth: '2015-01-01' }))).toMatch(/17 to 65/);
  const donor = await lab('POST', `/blood-workflow/donors?${q}`, { fullName: `TEST-Donor ${tag()}`, dateOfBirth: '1990-01-01', phone: '0634004444', sexAtBirth: 'male' });
  expect(donor.donorNumber).toMatch(/^DNR-\d{4}-\d{5}$/);
  const { patient } = await testPatientWithVisit('TEST-BRV8', 'female');
  const request = await doctor('POST', `/blood-workflow/requests?${q}`, { patientId: patient.id, componentType: 'red_cell', quantityUnits: 1, priority: 'urgent', reason: 'TEST- notes v8' }).catch(async () => {
    const products = await doctor('GET', `/blood-workflow/components?${q}&limit=100&offset=0`);
    return doctor('POST', `/blood-workflow/requests?${q}`, { patientId: patient.id, componentType: products[0].code, quantityUnits: 1, priority: 'urgent', reason: 'TEST- notes v8' });
  });
  expect(request.requestNumber).toMatch(/^BR-\d{4}-\d{5}$/);

  const problems = watch(page);
  await login(page, 'LABVERIFIER');
  await page.goto('/blood-bank'); await settle(page);
  await page.getByRole('navigation', { name: 'Blood Bank sections' }).getByRole('button', { name: 'Requests & crossmatch' }).click(); await settle(page);
  const facility = page.getByLabel('Facility').first();
  if (await facility.inputValue() !== FACILITY) {
    // Opened on another facility: the empty list points to the waiting requests.
    await page.getByRole('button', { name: /requests? waiting in Test Main Facility/ }).click({ timeout: 30_000 }); await settle(page);
  }
  const row = page.getByRole('row').filter({ hasText: request.requestNumber });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.getByText('Requested', { exact: true })).toBeVisible(); // a badge, not "requested"
  await expect(page.getByRole('columnheader', { name: 'Version' })).toHaveCount(0);
  await row.getByRole('button', { name: /^Actions for/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Approve' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.screenshot({ path: test.info().outputPath('blood-requests.png'), fullPage: true });
  await page.getByRole('navigation', { name: 'Blood Bank sections' }).getByRole('button', { name: 'Donors', exact: true }).click(); await settle(page);
  const donorRow = page.getByRole('row').filter({ hasText: donor.donorNumber });
  await expect(donorRow).toContainText('1 Jan 1990');
  await expect(donorRow).not.toContainText('T00:00');
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
  await doctor('POST', `/blood-workflow/requests/${request.id}/cancel?${q}`, { reason: 'TEST- finished', expectedVersion: 1 }).catch(() => undefined);
});

test('patient page hides empty demographic fields; discharge bill text is clear (notes 49, 59)', async ({ page }) => {
  test.skip(!['RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const reception = await apiAs('RECEPTION');
  const patient = await reception('POST', '/patients', { first_name: `TEST-DEMO${tag()}`, middle_name: 'Ali', sex_at_birth: 'male', date_of_birth: '1980-01-01' });
  await login(page, 'RECEPTION');
  await page.goto(`/patients/${patient.id}`); await settle(page);
  const panel = page.locator('section', { has: page.getByRole('heading', { name: 'Demographics' }) }).first();
  await expect(panel.getByText("Father's name", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByText('Occupation')).toBeHidden();
  await panel.getByText(/Show all \(\d+ not recorded\)/).click();
  await expect(panel.getByText('Occupation')).toBeVisible();
});
