// Design 4a fix 2: Patients list rows show age, sex, phone and a status badge; Everyone / Female /
// Male chips filter the list. TEST- data only.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('patients list shows phone and sex, and the sex chips filter', async ({ page }) => {
  test.skip(!hasCredentials('RECEPTION'), 'reception login not configured');
  const { patient, name } = await testPatientWithVisit('TEST-LIST', 'female');
  const reception = await apiAs('RECEPTION');
  await reception('POST', `/patients/${patient.id}/contacts`, { contact_type: 'phone', contact_value: '+252634120099', is_primary: true });

  const problems = watch(page);
  await login(page, 'RECEPTION');
  await page.goto('/patients'); await settle(page);
  await page.getByRole('searchbox', { name: 'Search patients' }).fill(name);
  const row = page.getByRole('list', { name: 'Patient list' }).getByRole('listitem').filter({ hasText: name });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText('Female');
  await expect(row).toContainText('63 412 0099');
  await expect(row).toContainText('Active');
  await expect(row.getByRole('link', { name: 'Open record' })).toBeVisible();

  await page.getByRole('group', { name: 'Sex' }).getByRole('button', { name: 'Male', exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole('group', { name: 'Sex' }).getByRole('button', { name: 'Female', exact: true }).click();
  await expect(row).toBeVisible();
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
