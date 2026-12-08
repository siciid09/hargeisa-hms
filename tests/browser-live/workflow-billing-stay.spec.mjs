// Backlog 2026-11-22b item 3 / BILLING-PROPOSAL.md 2.3, step 5: an admitted patient gets a bed-day
// charge per night (the first day at admission), the bill shows the stay and the deposit, and a
// deposit is kept as credit. TEST- data only; the hospital's deposit setting is not changed.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('admitted TEST- patient: bed day charged, stay shown, deposit kept as credit', async ({ page }) => {
  test.skip(!['ADMIN', 'DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const { patient, encounter } = await testPatientWithVisit('TEST-STAY', 'unknown', 'inpatient');
  const doctor = await apiAs('DOCTOR');
  const admin = await apiAs('ADMIN');
  await doctor('POST', '/admissions', { encounterId: encounter.id, patientId: patient.id, admissionType: 'inpatient', admissionReason: 'TEST- observation', admittedAt: new Date().toISOString() });
  await admin('POST', '/billing/accounts', { patientId: patient.id, currency: 'USD' }).catch(() => {});

  // Deposit (as the cashier would on the Take deposit panel).
  await admin('POST', `/billing/patients/${patient.id}/collect`, { deposit: true, amount: '25.00', paymentMethod: 'cash' });

  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto(`/billing/patients/${patient.id}`); await settle(page);
  const stay = page.getByRole('region', { name: 'Stay', exact: true });
  await expect(stay).toContainText('Admitted');
  await expect(stay).toContainText('Credit on account: USD 25.00');
  const charges = page.getByRole('region', { name: 'Charges' });
  await expect(charges).toContainText(/Stay ADM-/);
  await expect(charges.getByRole('row').filter({ hasText: 'Bed day' })).toHaveCount(1);
  await page.reload(); await settle(page);
  await expect(page.getByRole('region', { name: 'Charges' }).getByRole('row').filter({ hasText: 'Bed day' })).toHaveCount(1); // never twice

  // Step 6: discharge with a balance is refused until Billing approves it (owner decision 3).
  const admission = (await admin('GET', `/admissions?patientId=${patient.id}&limit=5`))[0];
  const discharge = { dischargedAt: new Date().toISOString(), disposition: 'home', finalDiagnosisSummary: 'TEST- observation complete' };
  await expect(doctor('POST', `/admissions/${admission.id}/discharge`, discharge)).rejects.toThrow(/approve discharge with a balance/);
  await page.goto(`/admissions/${admission.id}`); await settle(page);
  await page.getByRole('button', { name: 'Record discharge' }).click();
  const panel = page.getByRole('region', { name: 'Stay bill' });
  await expect(panel).toContainText(/Balance owed|need a price|has no price yet/);
  await panel.getByRole('button', { name: 'Approve discharge with balance' }).click();
  await panel.getByLabel('Reason').fill('TEST- family will pay next week');
  await panel.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(panel).toContainText('discharge approved');
  await doctor('POST', `/admissions/${admission.id}/discharge`, discharge);
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
