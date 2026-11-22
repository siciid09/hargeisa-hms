// Backlog 2026-11-22b item 3 / BILLING-PROPOSAL.md 2.7 phase 1: Zaad and eDahab payments need a
// transaction ID, and a reused ID is refused. SLSH waits for today's rate (the test never sets the
// hospital's real rate). TEST- data only.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('Zaad needs a transaction ID; a reused ID is refused; SLSH shows the rate', async ({ page }) => {
  test.skip(!['BILLING', 'ADMIN', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(300_000);
  const { patient } = await testPatientWithVisit('TEST-ZAAD');
  const billing = await apiAs('BILLING');
  const admin = await apiAs('ADMIN');
  const t = tag();
  const service = await billing('POST', '/billing/services', { code: `TEST-LAB-${t}`, name: `TEST- Lab test ${t}`, category: 'laboratory' });
  await billing('POST', '/billing/pricing', { serviceId: service.id, price: '5.00', currency: 'USD', effectiveFrom: new Date().toISOString().slice(0, 10) });
  await billing('POST', '/billing/accounts', { patientId: patient.id, currency: 'USD' });
  await billing('POST', '/billing/charges', { patientId: patient.id, serviceId: service.id, quantity: '1' });
  await billing('POST', '/billing/charges', { patientId: patient.id, serviceId: service.id, quantity: '1' });
  const reference = `TEST-ZD-${t}`;

  // The server refuses Zaad without an ID.
  await expect(admin('POST', '/billing/payments', { patientId: patient.id, amount: '1.00', currency: 'USD', paymentMethod: 'zaad' })).rejects.toThrow(/Zaad transaction ID/);

  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto(`/billing/patients/${patient.id}`); await settle(page);
  await page.getByRole('button', { name: 'Take payment' }).click();
  const panel = page.getByRole('dialog', { name: 'Take payment' });
  // Pay one of the two charges with Zaad.
  await panel.getByRole('checkbox').nth(1).uncheck();
  await panel.getByLabel('Method').selectOption('zaad');
  await expect(panel.getByRole('button', { name: 'Save payment' })).toBeDisabled();
  await panel.getByLabel(/Zaad transaction ID/).fill(reference);

  // SLSH: shows today's rate, or says it is not set yet.
  await panel.getByRole('button', { name: 'SLSH' }).click();
  await expect(panel.getByText(/Today’s rate: 1 USD =|rate is not set yet/)).toBeVisible();
  await panel.getByRole('button', { name: 'USD', exact: true }).click();

  await panel.getByRole('button', { name: 'Save payment' }).click();
  await expect(panel).toContainText('Payment saved', { timeout: 90_000 });
  await panel.getByRole('link', { name: 'Print receipt' }).click();
  await expect(page.getByRole('article', { name: 'Receipt' })).toContainText(`Zaad · Ref ${reference}`);

  // The same ID again is refused, naming the first receipt.
  await expect(admin('POST', '/billing/payments', { patientId: patient.id, amount: '5.00', currency: 'USD', paymentMethod: 'zaad', providerReference: reference })).rejects.toThrow(/already used on receipt RCT-/);
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
