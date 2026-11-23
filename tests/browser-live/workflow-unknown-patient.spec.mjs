// M1 (owner 2026-11-23): an unidentified emergency patient is registered without a name, gets a
// visit at once, and is linked to the real record later. TEST- data only (the "what you know" note
// and the real patient both start with TEST-).
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag, watch } from './roles-lib.mjs';

test('unknown patient: register from Emergency, open the arrival, then link to the real record', async ({ page }) => {
  test.skip(!['ADMIN', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/emergency'); await settle(page);
  const unknown = page.getByRole('form', { name: 'Register an unknown patient' });
  await unknown.getByLabel('Sex').selectOption('male');
  await unknown.getByLabel('Approximate age (years)').fill('40');
  await unknown.getByLabel('What you know (required)').fill(`TEST- road accident, no ID ${tag()}`);
  await unknown.getByRole('button', { name: 'Register unknown patient' }).click();
  const notice = page.getByRole('status').filter({ hasText: 'Unidentified male, about 40' });
  await expect(notice).toBeVisible({ timeout: 30_000 });
  const code = (await notice.innerText()).match(/U-[0-9A-F]{6}/)[0];

  // The arrival form starts with this patient; choose the new visit and open the episode.
  const arrival = page.locator('form').filter({ has: page.getByRole('button', { name: 'Open Emergency episode' }) });
  const visit = arrival.getByLabel('Open visit');
  await expect(visit.locator('option').nth(1)).toBeAttached({ timeout: 30_000 });
  await visit.selectOption({ index: 1 });
  await arrival.getByRole('button', { name: 'Open Emergency episode' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible({ timeout: 30_000 });

  // The temporary record: no MRN, a banner and "Link to real record".
  const admin = await apiAs('ADMIN');
  const temp = ((await admin('GET', `/patients?q=${code}&page=1&limit=5`)) ?? [])[0];
  expect(temp.identity_status).toBe('provisional');
  expect(temp.medical_record_number).toBeNull();
  const real = await (await apiAs('RECEPTION'))('POST', '/patients', { first_name: `TEST-Identified${tag()}`, last_name: 'Plan', sex_at_birth: 'male', date_of_birth: '1986-03-01' });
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

  // The real record opens and lists the linked temporary record; search no longer shows it.
  await page.waitForURL(new RegExp(`/patients/${real.id}`), { timeout: 30_000 }); await settle(page);
  await expect(page.getByRole('region', { name: 'Linked temporary records' })).toContainText(code);
  expect(((await admin('GET', `/patients?q=${code}&page=1&limit=20`)) ?? []).map((p) => p.id)).not.toContain(temp.id);
  expect((await admin('GET', `/patients/${temp.id}`)).identity_status).toBe('merged');
  expect(problems).toEqual([]);
});
