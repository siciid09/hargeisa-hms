// Front-desk and clinical workflows in the browser, one role each. TEST- data only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';
import { allowUnpaid } from './roles-lib.mjs';

async function fillField(scope, label, value) {
  // Labels may carry a 'Required' badge, e.g. 'First name Required'.
  const field = scope.getByLabel(new RegExp(`^${label}\\s*(Required)?$`));
  if ((await field.evaluate((el) => el.tagName)) === 'SELECT') await field.selectOption(value); else await field.fill(value);
}
async function noProblems(page, problems) {
  expect(problems, problems.join('\n')).toEqual([]);
  expect(await visibleErrors(page)).toEqual([]);
}

test('reception: registers a new patient', async ({ page }) => {
  test.skip(!hasCredentials('RECEPTION'), 'TEST- login not configured');
  const problems = watch(page);
  await login(page, 'RECEPTION');
  await page.goto('/patients'); await settle(page);
  await page.getByRole('button', { name: 'Register patient' }).first().click();
  const dialog = page.getByRole('dialog');
  const first = `TEST-PW-REG-${tag()}`;
  await fillField(dialog, 'First name', first);
  await fillField(dialog, "Father's name", 'Browser'); // Somali naming since the registration redesign
  await dialog.getByRole('combobox', { name: 'Sex' }).selectOption('male');
  await dialog.getByLabel('Patient has no phone').check();
  await dialog.getByLabel('Why is there no phone?').fill('TEST- elderly');
  await dialog.getByRole('button', { name: 'Register patient' }).click();
  // The new record opens in the patient detail view.
  await settle(page);
  await expect(page.getByText(first).first()).toBeVisible();
  await expect(page.getByText(/Registered/).first()).toBeVisible();
  await noProblems(page, problems);
});

test('doctor: orders a lab test from the catalog', async ({ page }) => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const { name } = await testPatientWithVisit('TEST-PW-LAB');
  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto('/laboratory'); await settle(page);
  await page.getByRole('button', { name: /^Orders$/ }).click().catch(() => undefined);
  await page.getByRole('button', { name: /^Create (an )?order$/ }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Patient', { exact: false }).first().fill(name);
  await dialog.getByRole('option', { name: new RegExp(name) }).first().click();
  const facility = dialog.getByLabel('Facility', { exact: true });
  if (await facility.count()) await facility.selectOption(FACILITY);
  await dialog.getByPlaceholder('Search active tests by name').fill('');
  await dialog.getByRole('listbox', { name: 'Active laboratory tests' }).getByRole('option').first().click();
  await dialog.getByRole('button', { name: 'Create order' }).click();
  // The new order opens in its detail view, with the patient's name instead of IDs.
  await expect(page.getByRole('dialog').getByText('Laboratory order')).toBeVisible();
  await expect(page.getByRole('dialog').getByText(new RegExp(name)).first()).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: /close/i }).first().click().catch(() => undefined);
  await settle(page);
  await expect(page.getByText(name).first()).toBeVisible();
  await noProblems(page, problems);
});

test('pharmacist: dispenses a prescription', async ({ page }) => {
  test.skip(!['PHARMACY', 'DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const { patient, encounter } = await testPatientWithVisit('TEST-PW-RX');
  const doctor = await apiAs('DOCTOR');
  const meds = await doctor('GET', '/medications?limit=20');
  const med = (meds.items ?? meds).find((m) => /^TEST-OMEP/.test(m.code)); // no stock link: DEMO- stock must not be used up
  const rx = await doctor('POST', '/medication-requests', { patientId: patient.id, encounterId: encounter.id, medicationId: med.id, status: 'active', intent: 'order', priority: 'routine',
    authoredAt: new Date().toISOString(), doseText: 'TEST- 1 tab', doseQuantity: 1, doseUnit: 'tab', route: 'oral', frequencyText: 'three times daily', frequencyPerDay: 3, durationDays: 5, quantityPrescribed: 15, refillsAllowed: 0 });
  await allowUnpaid('medication_request', rx.id); // pay first: payment is not part of this test
  const problems = watch(page);
  await login(page, 'PHARMACY');
  await page.goto('/pharmacy'); await settle(page);
  await page.getByRole('button', { name: 'Medication orders' }).first().click(); await settle(page);
  await page.getByRole('button', { name: new RegExp(rx.prescriptionNumber) }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Record dispense' }).click(); // in the order drawer
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Quantity dispensed').fill('15');
  await dialog.getByLabel('Unit').selectOption('tablet');
  await dialog.getByRole('button', { name: 'Record dispense' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Medication dispense recorded.' })).toBeVisible();
  await noProblems(page, problems);
});
