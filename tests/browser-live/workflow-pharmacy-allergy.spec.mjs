// Backlog 2026-11-22 A2: the pharmacist sees an allergy warning before dispensing and must confirm it.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';
import { allowUnpaid } from './roles-lib.mjs';

test('dispense dialog warns about a matching allergy and needs confirmation', async ({ page }) => {
  test.skip(!['PHARMACY', 'DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const { patient, encounter } = await testPatientWithVisit('TEST-PW-ALG');
  const doctor = await apiAs('DOCTOR');
  const meds = await doctor('GET', '/medications?limit=20');
  const med = (meds.items ?? meds).find((m) => /^TEST-OMEP/.test(m.code)); // no stock link: DEMO- stock must not be used up
  await doctor('POST', `/patients/${patient.id}/allergies`, { patientId: patient.id, encounterId: encounter.id, substanceName: `${med.genericName} (TEST- rash)`, clinicalStatus: 'active', verificationStatus: 'confirmed', criticality: 'high', reactionSummary: 'Rash' });
  const rx = await doctor('POST', '/medication-requests', { patientId: patient.id, encounterId: encounter.id, medicationId: med.id, status: 'active', intent: 'order', priority: 'routine',
    authoredAt: new Date().toISOString(), doseText: 'TEST- 1 tab', doseQuantity: 1, doseUnit: 'tab', route: 'oral', frequencyText: 'three times daily', frequencyPerDay: 3, durationDays: 5, quantityPrescribed: 15, refillsAllowed: 0 });
  await allowUnpaid('medication_request', rx.id); // pay first: payment is not part of this test
  const problems = watch(page);
  await login(page, 'PHARMACY');
  // Same link as the pharmacy queue's "Prescriptions" button.
  await page.goto(`/pharmacy?tab=orders&patientId=${patient.id}`); await settle(page);
  await page.getByRole('button', { name: new RegExp(rx.prescriptionNumber) }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Record dispense' }).click(); // in the order drawer
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toContainText('ALLERGY WARNING');
  await expect(dialog.getByRole('alert')).toContainText('HIGH RISK');
  await dialog.getByLabel('Quantity dispensed').fill('15');
  await dialog.getByLabel('Unit').selectOption('tablet');
  await dialog.getByRole('button', { name: 'Record dispense' }).click();
  await expect(dialog.getByText(/is required/)).toBeVisible();
  await dialog.getByLabel(/I checked this allergy/).check();
  await dialog.getByRole('button', { name: 'Record dispense' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Medication dispense recorded.' })).toBeVisible();
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
