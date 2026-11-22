// Backlog 2026-11-22b item 3 / BILLING-PROPOSAL.md 2.4: a walk-in joining the OPD queue gets a
// consultation charge automatically. Without a price it is "Needs price" and cannot be paid as
// free. TEST- data only; the test never sets a price on a real service.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

async function testQueue(admin, name, servicePoint) {
  const found = (await admin('GET', `/queues?q=${encodeURIComponent(name)}&limit=10`)).find((q) => q.name === name);
  if (found) return found.servicePoint === servicePoint && found.active ? found : admin('PATCH', `/queues/${found.id}`, { servicePoint, active: true });
  return admin('POST', '/queues', { facilityId: FACILITY, name, servicePoint });
}

test('walk-in check-in creates a consultation charge; without a price it is Needs price', async ({ page }) => {
  test.skip(!['ADMIN', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const admin = await apiAs('ADMIN');
  const reception = await apiAs('RECEPTION');
  const opd = await testQueue(admin, 'TEST-OPD Clinic', 'opd');
  const { patient } = await testPatientWithVisit('TEST-AUTO');
  await reception('POST', `/queues/${opd.id}/entries`, { patientId: patient.id, priority: 'routine' });

  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto(`/billing/patients/${patient.id}`); await settle(page);
  const charges = page.getByRole('region', { name: 'Charges' });
  const consult = charges.getByRole('row').filter({ hasText: 'Consultation' });
  await expect(consult).toHaveCount(1);
  const priced = await consult.textContent();
  if (/Needs price/.test(priced)) {
    // Never free by accident: it cannot be chosen for payment.
    await page.getByRole('button', { name: 'Take payment' }).click().catch(() => {});
    const panel = page.getByRole('dialog', { name: 'Take payment' });
    if (await panel.count()) await expect(panel.getByRole('checkbox', { name: /Consultation/ })).toBeDisabled();
  } else {
    await expect(consult).toContainText(/USD [1-9]/); // the hospital has priced consultations
  }
  // Opening the bill again does not create a second charge.
  await page.reload(); await settle(page);
  await expect(page.getByRole('region', { name: 'Charges' }).getByRole('row').filter({ hasText: 'Consultation' })).toHaveCount(1);
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
