// Patient registration redesign (B7): First/Father/Grandfather names + clan, Male/Female,
// age shortcut, Somaliland region -> district, +252 phone, emergency contact. TEST- data only.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, visibleErrors, watch } from './roles-lib.mjs';

test('reception registers a patient with the new form', async ({ page }, testInfo) => {
  test.skip(!hasCredentials('RECEPTION'), 'TEST- logins not configured');
  const problems = watch(page);
  await login(page, 'RECEPTION');
  await page.goto('/patients'); await settle(page);
  await page.getByRole('button', { name: 'Register patient' }).first().click();
  const dialog = page.getByRole('dialog');

  await expect(dialog.getByLabel('Gender identity')).toHaveCount(0);
  const sex = dialog.getByRole('combobox', { name: 'Sex' });
  await expect(sex.locator('option')).toHaveText(['Select…', 'Male', 'Female']);

  const stamp = Date.now().toString(36);
  await dialog.getByLabel('First name').fill(`TEST-Reg${stamp}`);
  await dialog.getByLabel(/^Father's name/).fill('Ahmed');
  await dialog.getByLabel("Grandfather's name").fill('Hassan');
  await dialog.getByLabel(/^Clan/).fill('TEST-clan');
  await sex.selectOption('female');
  await dialog.getByLabel('…or age in years').fill('34');
  await expect(dialog.getByLabel('Date of birth')).toHaveValue(`01/01/${new Date().getFullYear() - 34}`); // dd/mm/yyyy date field

  await dialog.getByLabel('Region', { exact: true }).selectOption('Maroodi Jeex');
  await dialog.getByLabel('District', { exact: true }).selectOption('Hargeisa');
  const phone = dialog.getByLabel('Phone number after +252').first();
  await phone.fill('0634123456');
  await expect(phone).toHaveValue('634123456');
  await dialog.getByLabel(/^Contact 1 — full name/).fill('TEST-Contact');
  await dialog.getByLabel('Contact 1 relationship').selectOption('brother');

  await page.screenshot({ path: testInfo.outputPath('registration-form.png'), fullPage: true });
  await dialog.getByRole('button', { name: 'Register patient' }).click();
  // Earlier TEST- runs used the same phone, so the duplicate warning (item 3) appears: continue.
  const duplicateWarning = page.getByRole('alertdialog', { name: 'This patient may already be registered' });
  await duplicateWarning.or(page.getByRole('dialog').filter({ hasText: 'PATIENT RECORD' })).first().waitFor();
  if (await duplicateWarning.isVisible()) await duplicateWarning.getByRole('button', { name: 'Ignore and continue' }).click();
  // The full record opens: phone, address and the estimated date of birth (no day shift).
  const record = page.getByRole('dialog').filter({ hasText: 'PATIENT RECORD' });
  await expect(record.getByRole('heading', { name: `TEST-Reg${stamp} Ahmed Hassan` })).toBeVisible();
  await expect(record.getByText('+252 63 412 3456')).toBeVisible();
  await expect(record.getByText(/Hargeisa/).first()).toBeVisible();
  await expect(record.getByText(`1 Jan ${new Date().getFullYear() - 34} (estimated)`)).toBeVisible();
  await expect(record.getByText('TEST-clan')).toBeVisible();
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});

test('registration blocks a short +252 number and a missing sex', async ({ page }) => {
  test.skip(!hasCredentials('RECEPTION'), 'TEST- logins not configured');
  await login(page, 'RECEPTION');
  await page.goto('/patients'); await settle(page);
  await page.getByRole('button', { name: 'Register patient' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('First name').fill('TEST-RegInvalid');
  await dialog.getByLabel('Phone number after +252').first().fill('123');
  await dialog.getByRole('button', { name: 'Register patient' }).click();
  await expect(dialog.getByText("Choose the patient's sex.")).toBeVisible();
  await expect(dialog.getByText(/Enter 7–9 digits after \+252/)).toBeVisible();
  await expect(dialog).toBeVisible();
});
