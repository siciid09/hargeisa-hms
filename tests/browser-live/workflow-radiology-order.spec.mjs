// Fix notes 2026-11-24 C: the doctor orders a chest X-ray in one step (patient -> study -> priority ->
// reason -> Create order); it appears at the top of Orders, highlighted. Radiology then uses one
// button per step: Schedule, Start study, Mark performed, Register study, Start report. Searching
// filters in place without reloading the page. TEST- patient only.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('one-step imaging order, then each radiology step has one clear button', async ({ browser }) => {
  test.skip(!['DOCTOR', 'RADIOLOGY', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(300_000);
  const { name } = await testPatientWithVisit('TEST-XRAY');

  // 1. Doctor: one form.
  const doctor = await (await browser.newContext()).newPage();
  const problems = watch(doctor);
  await login(doctor, 'DOCTOR');
  await doctor.goto('/radiology'); await settle(doctor);
  await doctor.getByRole('tab', { name: 'Orders' }).click();
  await doctor.getByRole('button', { name: 'New imaging order' }).click();
  const form = doctor.getByRole('form', { name: 'New imaging order' });
  await form.getByRole('button', { name: 'Create order' }).click();
  await expect(form).toContainText('Type at least 3 letters');
  await expect(form).toContainText('Choose the study.');
  await form.getByLabel('Patient').fill(name);
  await form.getByRole('option', { name: new RegExp(name) }).click();
  await expect(form).toContainText('Linked to the open visit');
  await form.getByLabel('Study', { exact: true }).selectOption('Chest X-ray');
  await expect(form).toContainText('X-ray · Chest');
  await form.getByLabel('Priority').selectOption('urgent');
  await form.getByLabel('Reason for the study').fill('TEST- cough for 3 weeks');
  await form.getByRole('button', { name: 'Create order' }).click();
  await expect(doctor.getByRole('status').filter({ hasText: `Order created: Chest X-ray for ${name}` })).toBeVisible({ timeout: 30_000 });
  const firstRow = doctor.locator('tbody tr').first();
  await expect(firstRow).toContainText(name);
  await expect(firstRow).toContainText('X-ray · Chest');
  await expect(firstRow).toHaveClass(/outline-amber-400/);
  await expect(firstRow).toContainText('Waiting for radiology to schedule it.');
  await expect(doctor.getByText(/requires the Imaging|permission/i)).toHaveCount(0);
  expect(await visibleErrors(doctor)).toEqual([]);

  // 2. Radiology: search filters in place, then one button per step.
  const rad = await (await browser.newContext()).newPage();
  await login(rad, 'RADIOLOGY');
  await rad.goto('/radiology'); await settle(rad);
  await rad.getByRole('tab', { name: 'Orders' }).click();
  const search = rad.getByRole('searchbox', { name: 'Search imaging orders' });
  await search.pressSequentially(name, { delay: 30 });
  await expect(rad.getByText('Loading Radiology…')).toHaveCount(0);
  await expect(search).toHaveValue(name);
  const row = rad.locator('tbody tr').filter({ hasText: name });
  await expect(row).toHaveCount(1, { timeout: 20_000 });
  const tomorrow = new Date(Date.now() + 86_400_000);
  const dd = String(tomorrow.getDate()).padStart(2, '0'); const mm = String(tomorrow.getMonth() + 1).padStart(2, '0');
  await row.getByLabel('Schedule time date').fill(`${dd}/${mm}/${tomorrow.getFullYear()}`);
  await row.getByLabel('Schedule time time').fill('09:00');
  await row.getByRole('button', { name: 'Schedule' }).click();
  await expect(rad.getByRole('status').filter({ hasText: 'Order scheduled.' })).toBeVisible();
  await row.getByRole('button', { name: 'Start study' }).click();
  await expect(rad.getByRole('status').filter({ hasText: 'Study started.' })).toBeVisible();
  await row.getByRole('button', { name: 'Mark performed' }).click();
  await expect(rad.getByRole('status').filter({ hasText: 'Marked as done' })).toBeVisible();
  await row.getByRole('button', { name: 'Register study' }).click();
  await expect(rad.getByRole('status').filter({ hasText: 'Study registered.' })).toBeVisible();
  await expect(row).toContainText('Study registered. Report next');
  await rad.getByRole('tab', { name: 'Studies' }).click();
  await rad.getByRole('searchbox', { name: 'Search studies' }).fill(name);
  const studyRow = rad.locator('tbody tr').filter({ hasText: name });
  await studyRow.getByRole('button', { name: 'Start report' }).click();
  await expect(rad.getByRole('status').filter({ hasText: 'Report started.' })).toBeVisible();
  await expect(studyRow).toContainText('Draft');
  expect(await visibleErrors(rad)).toEqual([]);
  expect(problems).toEqual([]);
});
