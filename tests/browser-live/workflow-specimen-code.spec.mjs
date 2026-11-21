// Backlog 2026-11-21 item 2: specimen tube codes. The TEST lab technician registers a specimen
// for a TEST- patient choosing the type from the list, sees the big code, records collection,
// sees the tube label with a barcode, then finds the specimen again by typing its code.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('specimen gets a short code, a tube label, and opens when the code is searched', async ({ page }, testInfo) => {
  test.skip(!['LAB', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const { name } = await testPatientWithVisit('TEST-SPEC');
  const problems = watch(page);
  await login(page, 'LAB');
  await page.goto('/laboratory'); await settle(page);
  await page.getByRole('navigation', { name: 'Laboratory sections' }).getByRole('button', { name: 'Specimens' }).click();
  await page.getByRole('button', { name: 'Register specimen' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Register specimen' });
  await dialog.getByRole('combobox', { name: 'Patient' }).fill(name);
  await dialog.getByRole('option', { name: new RegExp(name) }).click();
  await dialog.getByLabel(/Specimen type/).selectOption('Other');
  await dialog.getByLabel(/Other specimen type/).fill('TEST- bone marrow');
  await dialog.getByLabel(/Specimen type/).selectOption('Urine');
  await dialog.getByRole('button', { name: 'Register specimen', exact: true }).click();

  const detail = page.getByRole('dialog', { name: 'Specimen', exact: true });
  const codeBadge = detail.locator('.lab-specimen-code-lg');
  await expect(codeBadge).toHaveText(/^[ABCDEFGHJKMNPQRSTUVWXYZ]{3}[2-9]{3}$/);
  const code = (await codeBadge.textContent()).trim();
  await expect(detail.getByText(name).first()).toBeVisible();
  await detail.getByRole('button', { name: 'Record collection' }).click();
  await expect(detail.getByText('Specimen collection recorded.')).toBeVisible();
  const label = detail.getByLabel('Tube label preview');
  await expect(label).toContainText(code);
  await expect(label).toContainText(name);
  await expect(label.getByRole('img', { name: `Barcode ${code}` })).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Print tube label' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('specimen-detail.png') });
  await detail.getByRole('button', { name: 'Close Specimen' }).click();

  // Typing the code (lower case, with a space) opens the specimen and its results section.
  await page.getByRole('searchbox', { name: 'Specimen code' }).fill(`${code.slice(0, 3).toLowerCase()} ${code.slice(3)}`);
  await expect(page.getByRole('dialog', { name: 'Specimen', exact: true }).locator('.lab-specimen-code-lg')).toHaveText(code);
  await expect(page.getByRole('dialog', { name: 'Specimen', exact: true }).getByRole('region', { name: 'Results for this specimen' })).toBeVisible();
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});
