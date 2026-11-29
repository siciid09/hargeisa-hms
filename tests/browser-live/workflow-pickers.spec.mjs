// Record pickers replace typed IDs: emergency arrivals find the patient by name, and the
// blood traceability lookup finds the patient by name and shows a readable table.
import { test, expect } from '@playwright/test';
import { FACILITY, hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

async function pickPatient(scope, name) {
  await scope.getByPlaceholder('Name, MRN or phone').fill(name);
  await scope.getByRole('option', { name: new RegExp(name) }).first().click();
}

// Since the Emergency redesign (fix notes 2026-11-24, group C) the New arrival dialog picks the
// patient by name and uses (or starts) the visit itself: no visit list and no record IDs.
test('emergency arrival: find the patient by name; no record IDs to type', async ({ page }) => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(180_000);
  const { name } = await testPatientWithVisit('TEST-PW-ER');
  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto('/emergency'); await settle(page);
  await page.getByRole('button', { name: 'New arrival' }).click();
  const dialog = page.getByRole('dialog', { name: 'New arrival' });
  await expect(dialog.getByPlaceholder(/UUID/)).toHaveCount(0);
  await dialog.getByPlaceholder('Name, MRN or phone').fill(name);
  await page.getByRole('option', { name: new RegExp(name) }).first().click();
  await dialog.getByLabel('Name', { exact: true }).first().fill('TEST-Brother');
  await dialog.getByLabel('Relationship').selectOption('family');
  const facility = dialog.getByLabel('Facility');
  if (await facility.count()) await facility.selectOption(FACILITY);
  await dialog.getByRole('button', { name: 'Start emergency visit' }).click();
  await expect(page.getByRole('status').filter({ hasText: `${name} Patient is in the emergency queue` })).toBeVisible({ timeout: 45_000 });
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
