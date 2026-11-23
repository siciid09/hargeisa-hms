// B9: vital signs for an outpatient visit from the clinical record, with fixed units. TEST- data only.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('doctor records outpatient vital signs with fixed units', async ({ page }) => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const { patient } = await testPatientWithVisit('TEST-PW-VITALS', 'female', 'outpatient');
  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto(`/clinical/${patient.id}`); await settle(page);
  await page.getByRole('navigation', { name: 'Clinical record sections' }).getByRole('button', { name: /Clinical observations/ }).click();
  await page.getByRole('button', { name: 'Record vital signs' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Visit')).not.toHaveValue('');
  await dialog.getByLabel('Temperature (°C)').fill('37.4');
  await dialog.getByLabel('Systolic blood pressure (mmHg)').fill('120');
  await dialog.getByLabel('Diastolic blood pressure (mmHg)').fill('80');
  await dialog.getByLabel('Body weight (kg)').fill('61.5');
  await dialog.getByRole('button', { name: 'Save vital signs' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Temperature', { exact: true })).toBeVisible();
  await expect(page.getByText('37.4 °C')).toBeVisible();
  await expect(page.getByText('120 mmHg')).toBeVisible();
  await expect(page.getByText('61.5 kg')).toBeVisible();
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('out-of-range vital is refused before saving', async ({ page }) => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const { patient } = await testPatientWithVisit('TEST-PW-VITALS', 'male', 'outpatient');
  await login(page, 'DOCTOR');
  await page.goto(`/clinical/${patient.id}`); await settle(page);
  await page.getByRole('navigation', { name: 'Clinical record sections' }).getByRole('button', { name: /Clinical observations/ }).click();
  await page.getByRole('button', { name: 'Record vital signs' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Visit')).not.toHaveValue(''); // the visit list loads first
  await dialog.getByLabel('Systolic blood pressure (mmHg)').fill('80');
  await dialog.getByLabel('Diastolic blood pressure (mmHg)').fill('90');
  await dialog.getByRole('button', { name: 'Save vital signs' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Diastolic pressure must be lower than systolic.');
});
