// Record pickers replace typed IDs: emergency arrivals choose the patient's open visit, and the
// blood traceability lookup finds the patient by name and shows a readable table.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

async function pickPatient(scope, name) {
  await scope.getByPlaceholder('Name, MRN or phone').fill(name);
  await scope.getByRole('option', { name: new RegExp(name) }).first().click();
}

test('emergency arrival: find the patient and choose the open visit (no encounter ID)', async ({ page }) => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const { name, encounter } = await testPatientWithVisit('TEST-PW-ER');
  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto('/emergency'); await settle(page);
  const form = page.locator('form').filter({ has: page.getByLabel('Arrival type') });
  await expect(form.getByPlaceholder(/UUID/)).toHaveCount(0);
  await pickPatient(form, name);
  const visit = form.getByLabel('Open visit');
  await expect(visit.locator(`option[value="${encounter.id}"]`)).toHaveCount(1);
  await visit.selectOption(encounter.id);
  expect(problems, problems.join('\n')).toEqual([]);
  expect(await visibleErrors(page)).toEqual([]);
});

test('blood traceability: patient found by name; history shown as a table, not raw JSON', async ({ page }) => {
  test.skip(!['ADMIN', 'RECEPTION'].every(hasCredentials), 'logins not configured');
  const { name } = await testPatientWithVisit('TEST-PW-BLD');
  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/blood-bank'); await settle(page);
  await page.getByRole('button', { name: 'Traceability' }).first().click(); await settle(page);
  await pickPatient(page, name);
  await page.getByRole('button', { name: 'Show history' }).click();
  await expect(page.getByRole('heading', { name: /Transfusions/ })).toBeVisible();
  await expect(page.locator('pre')).toHaveCount(0);
  expect(problems, problems.join('\n')).toEqual([]);
  expect(await visibleErrors(page)).toEqual([]);
});
