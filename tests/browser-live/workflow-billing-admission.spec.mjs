// Billing officer bills a visit and a doctor admits a patient, in the browser. TEST- data only.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

async function noProblems(page, problems) {
  expect(problems, problems.join('\n')).toEqual([]);
  expect(await visibleErrors(page)).toEqual([]);
}

async function pickPatient(scope, name) {
  await scope.getByPlaceholder('Name, MRN or phone').fill(name);
  await scope.getByRole('option', { name: new RegExp(name) }).first().click();
}

test('billing officer: finds the patient, charges the visit, invoices it and issues the invoice', async ({ page }) => {
  test.skip(!['BILLING', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const { name, encounter } = await testPatientWithVisit('TEST-PW-BILL');
  const problems = watch(page);
  await login(page, 'BILLING');
  await page.goto('/billing'); await settle(page);

  await page.getByRole('button', { name: 'Charges', exact: true }).first().click(); await settle(page);
  await page.getByRole('button', { name: 'Record charge', exact: true }).click(); // opens the drawer
  const chargeForm = page.locator('form').filter({ has: page.getByRole('button', { name: 'Record charge' }) });
  await expect(chargeForm.getByText(/Patient ID|Encounter ID|source ID/)).toHaveCount(0);
  await pickPatient(chargeForm, name);
  const visit = chargeForm.getByLabel('Visit (optional)');
  await expect(visit.locator(`option[value="${encounter.id}"]`)).toHaveCount(1);
  await visit.selectOption(encounter.id);
  const service = chargeForm.locator('select[name="serviceId"]');
  // A priced TEST- service (the unpriced bed-day service can sort first and is refused).
  await service.selectOption(await service.locator('option', { hasText: /TEST-CONS-/ }).last().getAttribute('value'));
  await chargeForm.getByRole('button', { name: 'Record charge' }).click();
  await expect(page.getByText('Billing record saved.')).toBeVisible();
  expect(await visibleErrors(page)).toEqual([]);
  await settle(page);

  await page.getByRole('button', { name: 'Invoices', exact: true }).first().click(); await settle(page);
  await page.getByRole('button', { name: 'New invoice', exact: true }).click(); // opens the drawer
  const invoiceForm = page.locator('form').filter({ has: page.getByRole('button', { name: 'Create draft' }) });
  await pickPatient(invoiceForm, name);
  await invoiceForm.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByText(/Invoice INV-/).first()).toBeVisible();
  await settle(page);
  await page.getByRole('button', { name: /^Add .+ · / }).first().click();
  await settle(page);
  // Issuing asks to confirm (the invoice cannot be changed afterwards). The server must say it is issued:
  // an earlier version only looked for the word anywhere on the page.
  page.once('dialog', (dialog) => dialog.accept());
  const issue = page.waitForResponse((r) => /\/billing\/invoices\/[0-9a-f-]+\/actions\/issue$/.test(r.url()));
  await page.getByRole('button', { name: 'Issue invoice' }).click();
  expect((await issue).ok()).toBe(true);
  await expect(page.getByText('Billing workflow action completed.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Issue invoice' })).toHaveCount(0);
  await noProblems(page, problems);
});

test('doctor: admits a patient from an open visit', async ({ page }) => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const { name } = await testPatientWithVisit('TEST-PW-ADM', 'unknown', 'inpatient');
  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto('/admissions'); await settle(page);
  await page.getByRole('button', { name: 'New admission' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Find patient by name or medical record number').fill(name);
  await dialog.getByRole('button', { name: new RegExp(name) }).first().click();
  // 2026-11-24 I17: the patient's open visit is chosen for you (or 'Start a new inpatient visit now').
  const encounter = dialog.getByRole('combobox', { name: /^Visit/ });
  await expect(encounter).not.toHaveValue('', { timeout: 30_000 });
  await expect(encounter).not.toHaveValue('__new_visit__');
  await dialog.getByLabel('Admission type').selectOption('elective');
  await dialog.getByLabel('Admission source').selectOption('outpatient');
  await dialog.getByLabel('Admission reason').fill('TEST- browser walkthrough admission');
  await dialog.getByRole('button', { name: 'Create admission' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Admission created successfully.' })).toBeVisible();
  await noProblems(page, problems);
});
