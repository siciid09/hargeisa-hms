// Fix notes 2026-11-24 D15: the emergency DOCTOR starts a visit for a KNOWN patient with no open
// visit, and registers a NEW patient who can talk, without reception. TEST- data only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, watch } from './roles-lib.mjs';

/** Pick the TEST facility when the form asks which facility (more than one exists). */
async function chooseFacility(dialog) {
  const select = dialog.getByLabel('Facility');
  if (await select.count()) await select.selectOption(FACILITY);
}

test('doctor: known patient without a visit, and a new talking patient, go straight into the queue', async ({ page }) => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const known = await (await apiAs('RECEPTION'))('POST', '/patients', { first_name: `TEST-ERKnown${tag()}`, last_name: 'Patient', sex_at_birth: 'female', date_of_birth: '1990-05-01' });
  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto('/emergency'); await settle(page);

  // 1. Known patient, no open visit: the emergency visit is started automatically.
  await page.getByRole('button', { name: 'New arrival' }).click();
  let dialog = page.getByRole('dialog', { name: 'New arrival' });
  await dialog.getByPlaceholder('Name, MRN or phone').fill(known.first_name);
  await page.getByRole('option', { name: new RegExp(known.first_name) }).first().click();
  await dialog.getByLabel('Name', { exact: true }).first().fill('TEST-Husband');
  await dialog.getByLabel('Relationship').selectOption('family');
  await chooseFacility(dialog);
  await dialog.getByRole('button', { name: 'Start emergency visit' }).click();
  await expect(page.getByRole('status').filter({ hasText: `${known.first_name} Patient is in the emergency queue` })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole('region', { name: 'Selected patient' })).toContainText(/MRN-\d+ · \d+ y · Female · Visit ENC-\d+/);

  // 2. New patient who can talk: registered here, no reception needed.
  const first = `TEST-ERNew${tag()}`;
  await page.getByRole('button', { name: 'New arrival' }).click();
  dialog = page.getByRole('dialog', { name: 'New arrival' });
  await dialog.getByRole('button', { name: 'New patient' }).click();
  await dialog.getByRole('button', { name: 'Start emergency visit' }).click();
  await expect(dialog).toContainText("Type the father's name");
  await dialog.getByLabel('First name').fill(first);
  await dialog.getByLabel(/^Father's name/).fill('Hassan');
  await dialog.getByLabel('Sex').selectOption('male');
  await dialog.getByLabel('Age (years)').fill('35');
  await dialog.getByLabel('Relationship').selectOption('self');
  await chooseFacility(dialog);
  await dialog.getByRole('button', { name: 'Start emergency visit' }).click();
  await expect(page.getByRole('status').filter({ hasText: `${first} Hassan is in the emergency queue` })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole('region', { name: 'Selected patient' })).toContainText(/MRN-\d+ · 3[45] y · Male/);
  await expect(page.getByLabel('Arrival details')).toContainText('Came alone');
  expect(problems).toEqual([]);
});
