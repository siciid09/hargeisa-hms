// BILLING-PROPOSAL.md 2.5/2.6 (backlog 2026-11-22b item 3, step 1): patient bill view, Take
// payment, receipt (A4 / 80 mm) and COPY on reprint. TEST- data only.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('cashier finds the patient bill, takes payment and prints the receipt (COPY on reprint)', async ({ page }) => {
  test.skip(!['BILLING', 'CASHIER', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const { patient } = await testPatientWithVisit('TEST-BILL');
  const billing = await apiAs('BILLING');
  const t = tag();
  const service = await billing('POST', '/billing/services', { code: `TEST-CONS-${t}`, name: `TEST- Consultation ${t}`, category: 'consultation' });
  await billing('POST', '/billing/pricing', { serviceId: service.id, price: '15.00', currency: 'USD', effectiveFrom: new Date().toISOString().slice(0, 10) });
  await billing('POST', '/billing/accounts', { patientId: patient.id, currency: 'USD' });
  await billing('POST', '/billing/charges', { patientId: patient.id, serviceId: service.id, quantity: '2' });

  const problems = watch(page);
  // The real cashier role (owner check 2026-11-29): Take payment and receipts, not an administrator.
  await login(page, 'CASHIER');
  await page.getByRole('link', { name: 'Patient Bill' }).first().click();
  await page.getByRole('searchbox', { name: 'Find a patient' }).fill(patient.medicalRecordNumber ?? patient.medical_record_number);
  await page.getByRole('list', { name: 'Patients' }).getByRole('link').first().click();
  await settle(page);
  const totals = page.getByRole('region', { name: 'Totals' });
  await expect(totals).toContainText('USD 30.00'); // charged and owed
  await expect(page.getByRole('region', { name: 'Charges' })).toContainText('Not paid');

  await page.getByRole('button', { name: 'Take payment' }).click();
  const panel = page.getByRole('dialog', { name: 'Take payment' });
  await expect(panel.getByLabel(/Amount received/)).toHaveValue('30.00');
  await panel.getByLabel(/Amount received/).fill('40');
  await panel.getByRole('button', { name: 'Save payment' }).click();
  await expect(panel).toContainText('Payment saved', { timeout: 90_000 });
  await expect(panel).toContainText('USD 10.00 was more than owed');
  await panel.getByRole('link', { name: 'Print receipt' }).click();

  const receipt = page.getByRole('article', { name: 'Receipt' });
  await expect(receipt).toContainText(/RCT-/);
  await expect(receipt).toContainText(`TEST- Consultation ${t}`);
  await expect(receipt).toContainText('Balance left: USD 0.00');
  await expect(receipt).toContainText('Kept as credit: USD 10.00');
  await expect(receipt.getByLabel('Copy')).toHaveCount(0);
  await page.getByRole('button', { name: '80 mm' }).click();
  await expect(receipt).toHaveClass(/receipt-thermal/);
  if (process.env.HMS_SHOT_DIR) await page.screenshot({ path: `${process.env.HMS_SHOT_DIR}/receipt-thermal.png` });
  await page.reload(); await settle(page);
  await expect(page.getByRole('article', { name: 'Receipt' }).getByLabel('Copy')).toBeVisible();

  await page.getByRole('link', { name: '← Patient bill' }).click(); await settle(page);
  await expect(page.getByRole('region', { name: 'Totals' })).toContainText('USD 10.00'); // credit
  await expect(page.getByRole('region', { name: 'Charges' })).toContainText('Paid');
  if (process.env.HMS_SHOT_DIR) await page.screenshot({ path: `${process.env.HMS_SHOT_DIR}/patient-bill.png`, fullPage: true });
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
