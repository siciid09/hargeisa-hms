// DEMO dataset (owner request 2026-11-29): one realistic day in the TEST facility for showing the
// hospital. About 30 DEMO- patients with Somali names: registration, OPD queue, consultations, lab
// orders with verified results, X-rays with verified reports, prescriptions dispensed, 2 admissions,
// 1 emergency with triage, payments (cash, Zaad, e-Dahab) and the day's cash-up.
// Everything is created through the app as the TEST- staff logins, and every name, code and note
// starts with DEMO- so it can be found and removed later. Prices exist only on DEMO- services; no
// real price, deposit or exchange rate is touched.
//
// Safe to run again: every step first looks for what an earlier run made and only finishes what
// is missing (no second set of patients).
//   npx playwright test -c playwright.demo.config.mjs            (needs the app on :3000)
import { test, expect } from '@playwright/test';
import { FACILITY, TEST_DEPARTMENT, apiAs, login, settle } from '../browser-live/roles-lib.mjs';

const today = () => new Date().toISOString().slice(0, 10);
const at = (h, m = 0) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString(); };
const pick = (list, i) => list[i % list.length];
const log = (...a) => console.log('[demo]', ...a);
const items = (r) => r?.items ?? r ?? [];

// 30 people: first, father, grandfather, sex, age.
const PEOPLE = [
  ['Hodan', 'Ahmed', 'Jama', 'female', 28], ['Mohamed', 'Abdi', 'Warsame', 'male', 45], ['Amina', 'Yusuf', 'Hassan', 'female', 34],
  ['Abdirahman', 'Ismail', 'Farah', 'male', 61], ['Fadumo', 'Ali', 'Nur', 'female', 52], ['Khadar', 'Omar', 'Duale', 'male', 19],
  ['Sahra', 'Mohamed', 'Aden', 'female', 25], ['Guled', 'Hussein', 'Elmi', 'male', 8], ['Ayaan', 'Said', 'Robleh', 'female', 31],
  ['Mustafe', 'Abdillahi', 'Egal', 'male', 38], ['Nimco', 'Hassan', 'Dirie', 'female', 47], ['Abdikarim', 'Jama', 'Samatar', 'male', 70],
  ['Ifrah', 'Osman', 'Yonis', 'female', 22], ['Liban', 'Abdi', 'Shire', 'male', 5], ['Deeqa', 'Aden', 'Gelle', 'female', 39],
  ['Yasin', 'Muse', 'Haybe', 'male', 27], ['Ubah', 'Farah', 'Kahin', 'female', 58], ['Hamse', 'Ali', 'Bootaan', 'male', 33],
  ['Kowsar', 'Abdirahman', 'Mire', 'female', 3], ['Ilyas', 'Warsame', 'Gaas', 'male', 50], ['Hibo', 'Ismail', 'Daahir', 'female', 29],
  ['Saciid', 'Hirsi', 'Cawil', 'male', 66], ['Najma', 'Yusuf', 'Barre', 'female', 41], ['Bashir', 'Mohamud', 'Oogle', 'male', 24],
  ['Muna', 'Abdullahi', 'Faarax', 'female', 36], ['Cabdi', 'Nuur', 'Xasan', 'male', 12], ['Ruqia', 'Ahmed', 'Jibriil', 'female', 63],
  ['Faysal', 'Daud', 'Geedi', 'male', 44], ['Hawa', 'Osman', 'Rooble', 'female', 55], ['Abdiqani', 'Musa', 'Ciise', 'male', 30],
];
const COMPLAINTS = ['Fever and headache for 3 days', 'Cough for two weeks', 'Abdominal pain', 'High blood pressure follow-up', 'Diabetes check-up',
  'Joint pain', 'Diarrhoea for 2 days', 'Skin rash', 'Back pain', 'Antenatal check'];

async function tryStep(name, work) {
  try { return await work(); } catch (error) { log(`SKIP ${name}: ${String(error.message).slice(0, 220)}`); return null; }
}

test('DEMO day in the TEST facility', async ({ page }) => {
  test.setTimeout(60 * 60_000);
  const admin = await apiAs('ADMIN'); // also takes the payments: the TEST billing login has no payment permission
  const reception = await apiAs('RECEPTION');
  const doctor = await apiAs('DOCTOR');
  const lab = await apiAs('LAB');
  const radiology = await apiAs('RADIOLOGY');
  const pharmacy = await apiAs('PHARMACY');
  const billing = await apiAs('BILLING');

  // ---------------------------------------------------------------- set-up
  const allServices = items(await admin('GET', '/billing/services?page=1&limit=200'));
  const service = async (code, name, category, price) => {
    const found = allServices.find((s) => s.code === code);
    const svc = found ?? await billing('POST', '/billing/services', { code, name, category });
    if (!found) await billing('POST', '/billing/pricing', { serviceId: svc.id, price, currency: 'USD', effectiveFrom: today() });
    return svc;
  };
  const SVC = {
    cons: await service('DEMO-CONS-OPD', 'DEMO- OPD consultation', 'consultation', '5.00'),
    er: await service('DEMO-CONS-ER', 'DEMO- Emergency consultation', 'consultation', '10.00'),
    'DEMO-CBC': await service('DEMO-LAB-CBC', 'DEMO- Full blood count', 'laboratory', '4.00'),
    'DEMO-MRDT': await service('DEMO-LAB-MRDT', 'DEMO- Malaria rapid test', 'laboratory', '2.00'),
    'DEMO-RBS': await service('DEMO-LAB-RBS', 'DEMO- Random blood sugar', 'laboratory', '1.50'),
    xray: await service('DEMO-IMG-XRAY', 'DEMO- Chest X-ray', 'imaging', '12.00'),
    med: await service('DEMO-MED', 'DEMO- Medicines', 'pharmacy', '3.00'),
  };
  const catalog = async (code, name, category, specimen) => {
    const found = items(await admin('GET', `/lab-test-catalog?code=${code}&page=1&limit=5`).catch(() => [])).find((t) => t.code === code);
    return found ?? admin('POST', '/lab-test-catalog', { code, name, category, specimenType: specimen });
  };
  const TESTS = {
    cbc: await catalog('DEMO-CBC', 'DEMO- Full blood count', 'Haematology', 'Blood'),
    mrdt: await catalog('DEMO-MRDT', 'DEMO- Malaria rapid test', 'Parasitology', 'Blood'),
    rbs: await catalog('DEMO-RBS', 'DEMO- Random blood sugar', 'Chemistry', 'Blood'),
  };
  const RESULTS = { 'DEMO-CBC': ['Hb 12.8 g/dL, WBC 7.1, platelets 240', 'Hb 9.4 g/dL (low), WBC 11.2'], 'DEMO-MRDT': ['Negative', 'POSITIVE (P. falciparum)'], 'DEMO-RBS': ['6.2 mmol/L', '13.4 mmol/L (high)'] };

  const location = items(await admin('GET', `/inventory/locations?facilityId=${FACILITY}&q=DEMO&page=1&limit=10`).catch(() => [])).find((l) => l.code === 'DEMO-PH')
    ?? await admin('POST', '/inventory/locations', { facilityId: FACILITY, name: 'DEMO- Pharmacy', code: 'DEMO-PH', inventoryLocationType: 'PHARMACY' });
  const medicine = async (code, generic, strength, form, unit) => {
    const medication = items(await admin('GET', `/medications?q=${encodeURIComponent(generic)}&limit=20`).catch(() => [])).find((m) => m.code === code)
      ?? await admin('POST', '/medications', { code, genericName: generic, strength, dosageForm: form, route: 'oral' });
    const inv = items(await admin('GET', `/inventory/items?q=${code}&page=1&limit=5`).catch(() => [])).find((i) => i.code === `${code}-INV`)
      ?? await admin('POST', '/inventory/items', { code: `${code}-INV`, name: generic, itemType: 'MEDICATION', unitOfMeasure: unit, medicationId: medication.id, trackBatch: true, trackExpiry: true });
    let batch = items(await admin('GET', `/inventory/batches?itemId=${inv.id}&page=1&limit=5`).catch(() => []))[0];
    if (!batch) {
      batch = await admin('POST', '/inventory/batches', { itemId: inv.id, batchNumber: `${code}-B1`, lotNumber: `${code}-L1`, expiryDate: '2028-06-30' });
      await admin('POST', '/inventory/stock/receive', { itemId: inv.id, locationId: location.id, batchId: batch.id, quantity: 500, reason: 'DEMO- opening stock' });
    }
    return { medication, inv, batch, unit };
  };
  const MEDS = [
    await medicine('DEMO-AMOX500', 'DEMO-Amoxicillin', '500 mg', 'capsule', 'capsule'),
    await medicine('DEMO-PARA500', 'DEMO-Paracetamol', '500 mg', 'tablet', 'tablet'),
    await medicine('DEMO-AL20120', 'DEMO-Artemether/Lumefantrine', '20/120 mg', 'tablet', 'tablet'),
    await medicine('DEMO-METF500', 'DEMO-Metformin', '500 mg', 'tablet', 'tablet'),
  ];
  const byMedication = Object.fromEntries(MEDS.map((m) => [m.medication.id, m]));

  const queue = items(await admin('GET', `/queues?q=${encodeURIComponent('DEMO- OPD')}&page=1&limit=10`)).find((q) => q.name === 'DEMO- OPD Clinic')
    ?? await admin('POST', '/queues', { facilityId: FACILITY, name: 'DEMO- OPD Clinic', servicePoint: 'opd' });
  const doctorStaff = items(await admin('GET', '/staff?q=TEST-Doctor&page=1&limit=5'))[0];

  // Pay every priced, not yet billed item on the bill (the cashier's "Take payment").
  const payAll = async (patientId, i) => {
    const bill = await admin('GET', `/billing/patients/${patientId}/bill`);
    const due = (bill.groups ?? []).flatMap((g) => g.items ?? []).filter((x) => x.state === 'not_billed' && !x.needsPrice && Number(x.amount) > 0);
    if (!due.length) return;
    const amount = due.reduce((sum, x) => sum + Number(x.amount), 0).toFixed(2);
    const method = pick(['cash', 'cash', 'zaad', 'edahab'], i);
    await admin('POST', `/billing/patients/${patientId}/collect`, {
      chargeIds: due.map((x) => x.chargeId), amount, paymentMethod: method,
      ...(method === 'cash' ? {} : { providerReference: `DEMO-${method.toUpperCase()}-${Date.now().toString(36).toUpperCase()}${i}` }),
    });
  };
  const hasCharge = async (patientId, code) => (await admin('GET', `/billing/patients/${patientId}/bill`)).groups?.some((g) => g.items?.some((x) => x.serviceCode === code));
  const charge = async (p, svc) => { if (!(await hasCharge(p.patient.id, svc.code))) await billing('POST', '/billing/charges', { patientId: p.patient.id, encounterId: p.encounter.id, serviceId: svc.id, quantity: '1' }); };

  // ---------------------------------------------------------------- registration
  const patients = [];
  for (const [i, [first, father, grand, sex, age]] of PEOPLE.entries()) {
    const found = items(await reception('GET', `/patients?q=${encodeURIComponent(`DEMO-${first}`)}&page=1&limit=10`)).find((x) => (x.firstName ?? x.first_name) === `DEMO-${first}`);
    const patient = found ?? await reception('POST', '/patients', {
      first_name: `DEMO-${first}`, middle_name: father, last_name: grand, sex_at_birth: sex,
      date_of_birth: `${new Date().getFullYear() - age}-0${(i % 9) + 1}-1${i % 9}`, date_of_birth_estimated: false,
      contacts: [{ contact_type: 'phone', contact_value: `+252 63 4${String(10 + i).padStart(2, '0')} ${String(1000 + i * 37).slice(0, 4)}`, label: 'mobile' }],
    });
    const visits = items(await reception('GET', `/encounters?patientId=${patient.id}&page=1&limit=20`));
    const encounter = visits.find((v) => v.encounterType === 'outpatient' && v.status === 'in_progress')
      ?? await reception('POST', '/encounters', { facilityId: FACILITY, patientId: patient.id, encounterType: 'outpatient', departmentId: TEST_DEPARTMENT, status: 'in_progress', startedAt: at(8, i * 2 % 60) });
    patients.push({ patient, encounter, visits, name: `DEMO-${first} ${grand}`, i });
    await billing('POST', '/billing/accounts', { patientId: patient.id, currency: 'USD' }).catch(() => undefined);
  }
  log('patients', patients.length);

  // ---------------------------------------------------------------- OPD queue and consultations
  const board = await admin('GET', `/queues/${queue.id}/board`);
  const opd = patients.slice(0, 24);
  for (const p of opd) {
    p.entry = (board.entries ?? []).find((e) => e.patientId === p.patient.id)
      ?? await tryStep(`check-in ${p.name}`, () => reception('POST', `/queues/${queue.id}/entries`, { patientId: p.patient.id, assignedStaffId: doctorStaff?.id ?? null, priority: 'routine' }));
    await tryStep(`consultation ${p.name}`, async () => { await charge(p, SVC.cons); await payAll(p.patient.id, p.i); });
  }
  for (const p of opd.slice(0, 20)) {
    if (!p.entry || !['waiting', 'called', 'in_service'].includes(p.entry.status)) continue;
    await tryStep(`consult ${p.name}`, async () => {
      if (p.entry.status === 'waiting') await doctor('POST', `/queue-entries/${p.entry.id}/actions/call`, {});
      await doctor('POST', `/queue-entries/${p.entry.id}/actions/complete`, {});
    });
    await tryStep(`note ${p.name}`, () => doctor('PATCH', `/encounters/${p.encounter.id}`, { reasonText: `DEMO- ${pick(COMPLAINTS, p.i)}` }));
  }

  // ---------------------------------------------------------------- laboratory
  const labPlans = [TESTS.mrdt, TESTS.cbc, TESTS.rbs];
  for (const p of opd.slice(0, 10)) {
    await tryStep(`lab ${p.name}`, async () => {
      let order = items(await lab('GET', `/lab-orders?patientId=${p.patient.id}&page=1&limit=5`))[0];
      const labTest = order ? Object.values(TESTS).find((t) => order.testNames?.includes(t.name)) ?? pick(labPlans, p.i) : pick(labPlans, p.i);
      if (!order) {
        const request = await doctor('POST', '/service-requests', { facilityId: FACILITY, patientId: p.patient.id, encounterId: p.encounter.id, requestType: 'laboratory', category: 'laboratory', serviceName: `${labTest.code} ${labTest.name}`, status: 'active', intent: 'order' });
        order = await doctor('POST', '/lab-orders', { serviceRequestId: request.id, patientId: p.patient.id, encounterId: p.encounter.id, testIds: [labTest.id], specimenRequired: true, instructions: 'DEMO- routine' });
        await doctor('POST', `/lab-orders/${order.id}/submit`, {});
      }
      await charge(p, SVC[labTest.code]); await payAll(p.patient.id, p.i + 1);
      if (items(await lab('GET', `/lab-results?labOrderId=${order.id}&page=1&limit=5`).catch(() => [])).length) return;
      let specimen = items(await lab('GET', `/specimens?labOrderId=${order.id}&page=1&limit=5`).catch(() => []))[0];
      if (!specimen) {
        // As the Collect specimen button does: register, then collect (the tube code is made then).
        specimen = await lab('POST', '/specimens', { patientId: p.patient.id, labOrderId: order.id, encounterId: p.encounter.id, specimenType: 'Blood', bodySite: null, containerType: null, volume: null });
        await lab('POST', `/specimens/${specimen.id}/collect`, {});
      }
      for (const action of ['receive', 'process']) await lab('POST', `/specimens/${specimen.id}/${action}`, {}).catch(() => undefined);
      await lab('POST', `/lab-orders/${order.id}/start`, {}).catch(() => undefined);
      const detail = await lab('GET', `/lab-orders/${order.id}`);
      const item = (detail.items ?? detail.orderItems ?? [])[0];
      const value = pick(RESULTS[labTest.code], p.i);
      const result = await lab('POST', '/lab-results', { labOrderId: order.id, labOrderItemId: item?.id, specimenId: specimen.id, patientId: p.patient.id, encounterId: p.encounter.id,
        resultStatus: 'draft', resultText: value, conclusion: `DEMO- ${value}`, resultedAt: at(10, p.i), criticalResult: false });
      await lab('POST', `/lab-results/${result.id}/preliminary`, {});
      await admin('POST', `/lab-results/${result.id}/verify`, {});
      await lab('POST', `/specimens/${specimen.id}/complete`, {}).catch(() => undefined);
      await lab('POST', `/lab-orders/${order.id}/complete`, {}).catch(() => undefined);
    });
  }

  // ---------------------------------------------------------------- X-ray
  const xrayFindings = [['Lungs clear. Heart size normal.', 'Normal chest X-ray.'], ['Patchy opacity in the right lower zone.', 'Right lower lobe pneumonia likely.'], ['No fracture seen.', 'Normal study.']];
  const imaging = items(await admin('GET', '/imaging-orders?q=DEMO-&limit=100').catch(() => []));
  for (const [k, p] of opd.slice(10, 13).entries()) {
    await tryStep(`x-ray ${p.name}`, async () => {
      let order = imaging.find((o) => o.patientId === p.patient.id);
      if (!order) {
        const request = await doctor('POST', '/service-requests', { facilityId: FACILITY, patientId: p.patient.id, encounterId: p.encounter.id, requestType: 'imaging', category: 'imaging', serviceName: 'Chest X-ray', status: 'active', intent: 'order' });
        order = await doctor('POST', '/imaging-orders', { serviceRequestId: request.id, modality: 'X-ray', bodySite: 'Chest' });
      }
      await charge(p, SVC.xray); await payAll(p.patient.id, p.i);
      if (order.status === 'completed') return; // already reported and verified by an earlier run
      const step = async (path, body = {}) => radiology('POST', path, body).catch((e) => { if (!/-> (409|400)/.test(e.message)) throw e; });
      await step(`/imaging-orders/${order.id}/schedule`, { scheduledAt: new Date(Date.now() + (k + 1) * 600_000).toISOString() }); // must be in the future
      await step(`/imaging-orders/${order.id}/start`);
      await step(`/imaging-orders/${order.id}/perform`);
      const study = await radiology('POST', '/imaging-studies', { imagingOrderId: order.id, modality: 'X-ray', studyDate: at(11, k * 15 + 10) });
      const report = await radiology('POST', '/imaging-reports', { imagingStudyId: study.id, findings: `DEMO- ${xrayFindings[k][0]}`, impression: `DEMO- ${xrayFindings[k][1]}` });
      await radiology('POST', `/imaging-reports/${report.id}/preliminary`, {});
      await admin('POST', `/imaging-reports/${report.id}/verify`, {});
    });
  }

  // ---------------------------------------------------------------- prescriptions, paid and dispensed
  for (const p of opd.slice(0, 12)) {
    await tryStep(`prescription ${p.name}`, async () => {
      let rx = items(await doctor('GET', `/medication-requests?patientId=${p.patient.id}&page=1&limit=5`))[0];
      const m = rx ? byMedication[rx.medicationId] ?? pick(MEDS, p.i) : pick(MEDS, p.i);
      if (!rx) {
        rx = await doctor('POST', '/medication-requests', { patientId: p.patient.id, encounterId: p.encounter.id, medicationId: m.medication.id, status: 'active', intent: 'order', priority: 'routine',
          authoredAt: at(10, 30), doseText: '1 twice daily', doseQuantity: 1, doseUnit: m.unit, route: 'oral', frequencyText: 'twice daily', frequencyPerDay: 2, durationDays: 5, quantityPrescribed: 10, refillsAllowed: 0 });
      }
      if (rx.status !== 'active') return;
      await charge(p, SVC.med); await payAll(p.patient.id, p.i + 2);
      await admin('POST', '/billing/clearances', { entityType: 'medication_request', entityId: rx.id, reason: 'DEMO- paid at the cashier (DEMO-MED)' }).catch(() => undefined);
      await pharmacy('POST', '/medication-dispenses', { medicationRequestId: rx.id, patientId: p.patient.id, medicationId: m.medication.id, inventoryItemId: m.inv.id, inventoryLocationId: location.id,
        inventoryBatchId: m.batch.id, quantity: 10, unit: m.unit, status: 'completed', dispensedAt: at(11, p.i), allergiesChecked: true });
    });
  }

  // ---------------------------------------------------------------- two admissions with a bed and a deposit
  for (const [k, p] of [patients[3], patients[16]].entries()) {
    await tryStep(`admission ${p.name}`, async () => {
      let admission = items(await doctor('GET', `/admissions?patientId=${p.patient.id}&page=1&limit=5`))[0];
      if (!admission) {
        const inpatient = await reception('POST', '/encounters', { facilityId: FACILITY, patientId: p.patient.id, encounterType: 'inpatient', departmentId: TEST_DEPARTMENT, status: 'in_progress', startedAt: at(12, k * 20) });
        admission = await doctor('POST', '/admissions', { encounterId: inpatient.id, patientId: p.patient.id, admissionType: 'inpatient', admissionReason: k ? 'DEMO- Uncontrolled diabetes' : 'DEMO- Pneumonia, needs IV antibiotics', admittedAt: at(12, k * 20) });
      }
      const bill = await admin('GET', `/billing/patients/${p.patient.id}/bill`);
      if (Number(bill.totals?.credit ?? 0) > 0) return;
      await admin('POST', `/billing/patients/${p.patient.id}/collect`, { deposit: true, amount: '50.00', paymentMethod: k ? 'zaad' : 'cash', ...(k ? { providerReference: `DEMO-ZAAD-DEP-${Date.now().toString(36).toUpperCase()}` } : {}) });
    });
  }

  // ---------------------------------------------------------------- one emergency, triaged as very urgent
  const er = patients[29];
  const erVisit = items(await reception('GET', `/encounters?patientId=${er.patient.id}&page=1&limit=20`)).find((v) => v.encounterType === 'emergency' && v.status === 'in_progress')
    ?? await reception('POST', '/encounters', { facilityId: FACILITY, patientId: er.patient.id, encounterType: 'emergency', status: 'in_progress', startedAt: at(13, 5) });
  const events = items(await reception('GET', `/encounters/${erVisit.id}/emergency-events`).catch(() => []));
  const event = events[0] ?? await tryStep('emergency', () => reception('POST', `/encounters/${erVisit.id}/emergency-events`, { eventType: 'emergency',
    summary: 'DEMO- Motorbike accident on the Berbera road',
    arrival: { broughtByName: 'DEMO- Abdi Yusuf', broughtByPhone: '+252 63 400 1234', broughtByRelationship: 'bystander', informantName: 'DEMO- Abdi Yusuf', informantRelationship: 'Bystander' } }));
  if (event) {
    await tryStep('emergency payment', async () => { await charge({ patient: er.patient, encounter: erVisit }, SVC.er); await payAll(er.patient.id, 3); });
    await login(page, 'NURSE');
    await page.goto('/emergency'); await settle(page, 8000);
    await tryStep('triage', async () => {
      await page.getByText(new RegExp(er.name.split(' ')[0])).first().click();
      await page.getByRole('combobox', { name: /^Acuity/ }).selectOption('2');
      await page.getByRole('textbox', { name: /^Main complaint/ }).fill('DEMO- Leg injury after a motorbike accident, conscious');
      await page.getByRole('button', { name: 'Save triage' }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible({ timeout: 30_000 });
    });
  }

  const cashUp = await tryStep('cash-up', () => admin('GET', `/billing/cash-up?date=${today()}`));
  log('cash-up', JSON.stringify(cashUp?.cashiers?.map((c) => [c.cashier, c.total]) ?? cashUp ?? {}).slice(0, 300));
  log('done');
});
