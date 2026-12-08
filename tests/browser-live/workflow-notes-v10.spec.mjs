// Day 3 notes 102-148 (owner 2026-12-07), first batch: checks through the API and the screen. TEST- data only,
// Test Main Facility only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag } from './roles-lib.mjs';

const refused = (call) => call.then(() => 'saved', (e) => e.message);

test('111/112: ambulance numbers are unique for the hospital; real phone and words required', async () => {
  test.skip(!hasCredentials('RECEPTION'), 'TEST- logins not configured');
  const reception = await apiAs('RECEPTION');
  const t = tag();
  const base = { facilityId: FACILITY, reason: `TEST- transfer ${t}`, callerName: 'TEST-Caller', pickupLocation: 'TEST- Jigjiga Yar market', destinationLocation: 'TEST- Emergency department' };
  expect(await refused(reception('POST', '/ambulance-requests', { ...base, callerPhone: '6786768' }))).toMatch(/valid caller phone/);
  expect(await refused(reception('POST', '/ambulance-requests', { ...base, callerPhone: '63 400 1234', pickupLocation: 'bmn' }))).toMatch(/Pickup location/);
  expect(await refused(reception('POST', '/ambulance-requests', { ...base, callerPhone: '63 400 1234', reason: 'm mn' }))).toMatch(/Reason/);
  const a = await reception('POST', '/ambulance-requests', { ...base, callerPhone: '63 400 1234' });
  const b = await reception('POST', '/ambulance-requests', { ...base, reason: `TEST- transfer two ${t}`, callerPhone: '63 400 1234' });
  const read = async (x) => reception('GET', `/ambulance-requests/${x.id}?facilityId=${FACILITY}`);
  const num = (x) => x.requestNumber ?? x.request_number;
  const [ra, rb] = [await read(a), await read(b)];
  expect(num(ra)).toMatch(/^AMB-\d{6}$/);
  expect(num(rb)).not.toBe(num(ra));
  expect(Number(num(rb).slice(4))).toBe(Number(num(ra).slice(4)) + 1);
  // Above every number any facility counter gave before (AMB-000006 was used twice).
  expect(Number(num(ra).slice(4))).toBeGreaterThan(6);
});

test('120/121: referral reason must be words; a department here is Internal', async () => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const doctor = await apiAs('DOCTOR'); const reception = await apiAs('RECEPTION');
  const p = await reception('POST', '/patients', { first_name: `TEST-REF${tag()}`, last_name: 'Patient', sex_at_birth: 'female', date_of_birth: '1990-01-01' });
  const departments = await doctor('GET', '/departments?limit=50');
  const dep = (departments.items ?? departments).find((d) => /TEST-/.test(d.name));
  expect(await refused(doctor('POST', '/referrals', { patientId: p.id, toDepartmentId: dep.id, reason: 'bkbkj' }))).toMatch(/Reason for referral/);
  expect(await refused(doctor('POST', '/referrals', { patientId: p.id, toDepartmentId: dep.id, reason: 'TEST- specialist review', referralType: 'external' }))).toMatch(/Internal/);
  const made = await doctor('POST', '/referrals', { patientId: p.id, toDepartmentId: dep.id, reason: 'TEST- specialist review' });
  expect(made.referralType ?? made.referral_type).toBe('internal');
});

test('106: a blood donation cannot be dated in the future', async () => {
  test.skip(!hasCredentials('LAB'), 'TEST- logins not configured');
  const lab = await apiAs('LAB');
  const q = `facilityId=${FACILITY}`;
  const donors = await lab('GET', `/blood-workflow/donors?${q}&limit=100&offset=0`);
  const eligible = donors.find((d) => d.eligibilityStatus === 'eligible');
  test.skip(!eligible, 'no eligible TEST donor');
  const future = new Date(Date.now() + 15 * 86400000).toISOString();
  expect(await refused(lab('POST', `/blood-workflow/donations?${q}`, { donorId: eligible.id, donationType: 'whole_blood', collectedAt: future, volumeMl: 450 }))).toMatch(/Collected at cannot be in the future/);
});

test('118: the 80 mm receipt prints on an 80 mm wide page', async ({ page }) => {
  test.skip(!hasCredentials('CASHIER'), 'TEST- logins not configured');
  test.setTimeout(180_000);
  await login(page, 'CASHIER');
  await page.goto('/billing/cash-up'); await settle(page);
  const cashier = await apiAs('CASHIER');
  const payments = await cashier('GET', '/billing/payments?limit=20').catch(() => []);
  const list = payments.items ?? payments.payments ?? payments;
  const pay = Array.isArray(list) ? list.find((x) => x.id) : null;
  test.skip(!pay, 'no payment to print');
  await page.goto(`/billing/receipts/${pay.id}`); await settle(page);
  await page.getByRole('group', { name: 'Receipt size' }).getByRole('button', { name: /80/ }).click();
  await page.emulateMedia({ media: 'print' });
  const pdf = await page.pdf({ preferCSSPageSize: true });
  const box = pdf.toString('latin1').match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
  expect(box).not.toBeNull();
  expect(Math.round(Number(box[1]))).toBeGreaterThanOrEqual(224); // 80 mm = 226.8 pt (not A4 = 595 pt)
  expect(Math.round(Number(box[1]))).toBeLessThanOrEqual(230);
});

test('140: an unusual blood amount for a baby needs a reason; 141: short dispatch numbers', async () => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const doctor = await apiAs('DOCTOR'); const reception = await apiAs('RECEPTION');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date());
  const baby = await reception('POST', '/patients', { first_name: `TEST-BABY${tag()}`, last_name: 'Patient', sex_at_birth: 'male', date_of_birth: today });
  const q = `facilityId=${FACILITY}`;
  const body = { patientId: baby.id, componentType: 'red_cells', quantityUnits: 28, priority: 'emergency', reason: 'TEST- low haemoglobin' };
  const comps = await doctor('GET', `/blood-workflow/components?${q}&limit=100&offset=0`).catch(() => []);
  const red = (comps.find?.((c) => /red/i.test(`${c.code} ${c.displayName}`)) ?? {}).code;
  if (red) body.componentType = red;
  expect(await refused(doctor('POST', `/blood-workflow/requests?${q}`, body))).toMatch(/Unusual amount: 28 units is a very large amount for a baby/);
  const made = await doctor('POST', `/blood-workflow/requests?${q}`, { ...body, quantityUnits: 2, highQuantityReason: 'TEST- exchange transfusion planned by the paediatrician' });
  expect(made.requestNumber).toMatch(/^BR-\d{4}-\d{5}$/);
  expect((await doctor('POST', `/blood-workflow/requests?${q}`, { ...body, quantityUnits: 1 })).requestNumber).toMatch(/^BR-/);
});

test('105: a baby registered as a patient gets its own open visit', async () => {
  test.skip(!['MIDWIFE', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(180_000);
  const midwife = await apiAs('MIDWIFE');
  const { testPatientWithVisit } = await import('./roles-lib.mjs');
  const { patient } = await testPatientWithVisit('TEST-NBV10', 'female', 'inpatient');
  const preg = await midwife('POST', '/maternity/pregnancies', { patientId: patient.id, lmpDate: new Date(Date.now() - 39 * 7 * 86_400_000).toISOString().slice(0, 10), gravida: 1, para: 0 });
  await midwife('POST', `/maternity/pregnancies/${preg.id}/actions/admit_labour`, { onsetType: 'spontaneous', systolic: 118, diastolic: 74 });
  await midwife('POST', `/maternity/pregnancies/${preg.id}/actions/record_delivery`, { deliveryAt: new Date(Date.now() - 600_000).toISOString(), deliveryMode: 'spontaneous_vaginal', estimatedBloodLossMl: 250, placentaComplete: true, maternalCondition: 'Stable', newborns: [{ sexAtBirth: 'female', birthWeightG: 3200, apgar1: 8, apgar5: 9 }] });
  const newborn = (await midwife('GET', `/maternity/pregnancies/${preg.id}`)).newborns[0];
  const reg = await midwife('POST', `/newborns/${newborn.id}/register-patient`, {});
  expect(reg.visitNumber).toMatch(/^ENC-\d{6}$/);
  const visits = await (await apiAs('RECEPTION'))('GET', `/encounters?patientId=${reg.patientId}&limit=5`);
  const list = visits.items ?? visits;
  expect(list.some((v) => (v.status ?? v.encounter_status) === 'in_progress' && /inpatient/.test(v.encounterType ?? v.encounter_type))).toBe(true);
});
