// Manual test guide walks (2026-11-25) for areas that had no end-to-end test: record a consent on the
// patient profile, create a referral, create an ambulance request. TEST- data only.
import { test, expect } from '@playwright/test';
import { FACILITY, hasCredentials, login, settle, tag, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('consent: doctor records a treatment consent signed by the patient with a staff witness', async ({ page }) => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(180_000);
  const { patient } = await testPatientWithVisit('TEST-CONSENT');
  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto(`/patients/${patient.id}`); await settle(page);
  await page.getByRole('button', { name: 'Record consent' }).first().click();
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Record consent' }) }).last();
  await form.getByRole('combobox', { name: /^Consent for/ }).selectOption('treatment');
  await form.getByRole('combobox', { name: /^Signed by/ }).selectOption('self');
  await form.getByRole('textbox', { name: /^Signer/ }).fill('TEST-Consent Patient');
  // The witness is the searchable staff picker now (notes 74-95).
  const witness = form.getByRole('combobox', { name: /witness|Type a name/i }).first();
  await witness.click(); await witness.pressSequentially('TEST-Nurse', { delay: 40 }); await page.waitForTimeout(2000);
  await page.getByRole('option', { name: /TEST-Nurse/ }).first().click({ timeout: 30_000 });
  await form.getByRole('textbox', { name: /^Notes/ }).fill('TEST- consent walk');
  await form.getByRole('button', { name: 'Record consent' }).click();
  await expect(page.getByText('No consents recorded.')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText('TEST-Consent Patient').first()).toBeVisible();
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('referral: doctor refers a TEST- patient to another department', async ({ page }) => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(180_000);
  const { name } = await testPatientWithVisit('TEST-REFER');
  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto('/referrals'); await settle(page);
  await page.getByRole('button', { name: 'New referral' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByPlaceholder(/name, phone or MRN/i).first().fill(name);
  await dialog.getByRole('button', { name: new RegExp(name) }).or(page.getByRole('option', { name: new RegExp(name) })).first().click();
  const fields = await dialog.locator('select').all();
  for (const select of fields) { if (!(await select.inputValue())) { const count = await select.locator('option').count(); if (count > 1) await select.selectOption({ index: 1 }); } }
  await dialog.getByRole('textbox', { name: /Reason for referral/i }).fill(`TEST- needs specialist review ${tag()}`);
  await dialog.getByRole('button', { name: 'Create referral' }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText(name).first()).toBeVisible({ timeout: 30_000 });
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('ambulance: admin creates a transport request', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin login not configured');
  test.setTimeout(180_000);
  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/transport'); await settle(page);
  await page.getByRole('button', { name: 'New request' }).click();
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Create request' }) });
  const facility = form.getByRole('combobox', { name: /^Facility/ });
  if (await facility.count()) await facility.selectOption(FACILITY).catch(() => undefined);
  const reason = `TEST- transfer to referral hospital ${tag()}`;
  await form.getByRole('textbox', { name: /^Reason/ }).fill(reason);
  await form.getByRole('textbox', { name: /^Caller name/ }).fill('TEST-Caller');
  await form.getByRole('textbox', { name: /^Caller phone/ }).fill('+252 63 400 3333');
  await form.getByRole('textbox', { name: /^Pickup location/ }).fill('TEST- Hargeisa market');
  await form.getByRole('textbox', { name: /^Destination/ }).fill('TEST- Hargeisa Group Hospital');
  await form.getByRole('button', { name: 'Create request' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Transport request saved.' }).or(page.getByText('Transport request saved.')).first()).toBeVisible({ timeout: 30_000 });
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});
