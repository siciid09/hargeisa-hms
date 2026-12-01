// M1 (owner 2026-11-23) + fix notes 2026-11-24 D/J: the DOCTOR presses "Unknown patient" at the top
// of Emergency; one form registers the temporary record, starts the visit and puts the patient in
// the queue with who brought them. The card shows the temporary name, never IDs; the episode shows
// "Unidentified – not yet linked" and "Link to real record". TEST- data only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, watch } from './roles-lib.mjs';

/** Pick the TEST facility when the form asks which facility (more than one exists). */
async function chooseFacility(dialog) {
  const select = dialog.getByLabel('Facility');
  if (await select.count()) await select.selectOption(FACILITY);
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

test('unknown patient: doctor registers from the top of Emergency, then links to the real record', async ({ page }) => {
  test.skip(!['DOCTOR', 'ADMIN', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto('/emergency'); await settle(page);
  await page.getByRole('button', { name: 'Unknown patient' }).click();
  const dialog = page.getByRole('dialog', { name: 'Unknown patient' });
  await dialog.getByRole('button', { name: 'Register and start visit' }).click();
  await expect(dialog).toContainText('Write what you know');
  await dialog.getByLabel('Sex').selectOption('male');
  await dialog.getByLabel('Approximate age (years)').fill('40');
  await dialog.getByLabel('What you know').fill(`TEST- road accident, no ID ${tag()}`);
  await dialog.getByLabel('Name', { exact: true }).first().fill('TEST-Bystander Ali');
  await dialog.getByLabel('Phone').fill('+252 63 400 0000');
  await dialog.getByLabel('Relationship').selectOption('bystander');
  await dialog.getByLabel('Who they are').fill('Bystander');
  await chooseFacility(dialog);
  await dialog.getByRole('button', { name: 'Register and start visit' }).click();
  const notice = page.getByRole('status').filter({ hasText: 'Unidentified male, about 40' });
  await expect(notice).toBeVisible({ timeout: 45_000 });
  const code = (await notice.innerText()).match(/U-[0-9A-F]{6}/)[0];

  // Queue card and episode: names, not IDs; banner and arrival details.
  const card = page.getByRole('region', { name: 'Emergency queue' }).getByRole('button').filter({ hasText: code });
  await expect(card).toContainText('waiting');
  await expect(card).toContainText('Not triaged');
  const patient = page.getByRole('region', { name: 'Selected patient' });
  await expect(patient).toContainText('Unidentified – not yet linked');
  // The doctor role cannot link records (needs patients.update); the banner says who can.
  await expect(patient.getByRole('button', { name: 'Link to real record' }).or(patient.getByText('ask reception or an administrator to link it'))).toBeVisible();
  await expect(page.getByLabel('Arrival details')).toContainText('TEST-Bystander Ali · Bystander · +252 63 400 0000');
  expect(await page.getByRole('main').innerText()).not.toMatch(UUID);
  await expect(page.getByRole('main')).not.toContainText(/application user|owner acknowledgement|Named, versioned|Authenticated audit/);

  // Triage gives the card its colour; the activity shows who did it by name.
  await page.getByRole('combobox', { name: /^Acuity/ }).selectOption('2');
  await page.getByRole('textbox', { name: /^Main complaint/ }).fill('TEST- head injury');
  await page.getByRole('button', { name: 'Save triage' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Triage saved, but not finished yet. Press Finish triage.' })).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText('Very urgent');
  await expect(page.getByText(/^by /).first()).not.toHaveText(/unknown|[0-9a-f]{8}-/);

  // Link to the real record from the patient page (existing M1 flow).
  const admin = await apiAs('ADMIN');
  const temp = ((await admin('GET', `/patients?q=${code}&page=1&limit=5`)) ?? [])[0];
  expect(temp.identity_status).toBe('provisional');
  const real = await (await apiAs('RECEPTION'))('POST', '/patients', { first_name: `TEST-Identified${tag()}`, last_name: 'Plan', sex_at_birth: 'male', date_of_birth: '1986-03-01' });
  await login(page, 'ADMIN');
  await page.goto(`/patients/${temp.id}`); await settle(page);
  const banner = page.getByRole('region', { name: 'Unidentified patient' });
  await expect(banner).toContainText(code);
  await banner.getByRole('button', { name: 'Link to real record' }).click();
  const form = page.getByRole('form', { name: 'Link to real record' });
  await form.getByPlaceholder('Name, MRN or phone').fill(real.first_name);
  await page.getByRole('option', { name: new RegExp(real.first_name) }).first().click();
  await form.getByLabel(/How was the patient identified/).fill('TEST- national ID card seen');
  await form.getByLabel(/Reason/).fill('TEST- patient gave their name');
  await form.getByRole('button', { name: 'Link records' }).click();
  await page.waitForURL(new RegExp(`/patients/${real.id}`), { timeout: 30_000 }); await settle(page);
  await expect(page.getByRole('region', { name: 'Linked temporary records' })).toContainText(code);
  expect((await admin('GET', `/patients/${temp.id}`)).identity_status).toBe('merged');
  expect(problems).toEqual([]);
});
