// Backlog 2026-11-21 item 6: admin-editable region/district list, "Other" in dropdowns, and a
// second emergency contact. The admin adds a TEST- district in Settings → Address lists (then
// hides it again); reception sees it, uses "Other" for a relationship, and saves two contacts.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag, visibleErrors, watch } from './roles-lib.mjs';

test('admin edits the district list; registration offers it, Other, and two emergency contacts', async ({ browser }) => {
  test.skip(!['ADMIN', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const t = tag();
  const district = `TEST-District ${t}`;

  // 1. Admin adds a district to Gabiley in Settings.
  const adminPage = await (await browser.newContext()).newPage();
  const problems = watch(adminPage);
  await login(adminPage, 'ADMIN');
  await adminPage.goto('/settings'); await settle(adminPage);
  await adminPage.getByRole('button', { name: /Address lists/ }).first().click();
  const lists = adminPage.getByLabel('Address lists');
  await expect(lists.getByText('Maroodi Jeex', { exact: true })).toBeVisible();
  await lists.locator('li').filter({ hasText: /^Gabiley/ }).getByRole('button', { name: /districts$/ }).click();
  await lists.getByLabel('New district in Gabiley').fill(district);
  await lists.getByRole('button', { name: 'Add district' }).click();
  await expect(adminPage.getByRole('status').filter({ hasText: `${district} added to Gabiley.` })).toBeVisible();

  // 2. Reception registers with that district, a relationship typed under Other, and two contacts.
  const page = await (await browser.newContext()).newPage();
  problems.push(...watch(page));
  await login(page, 'RECEPTION');
  await page.goto('/patients'); await settle(page);
  await page.getByRole('button', { name: 'Register patient' }).first().click();
  const dialog = page.getByRole('dialog').first();
  await dialog.getByLabel('First name').fill(`TEST-Lists${t}`);
  await dialog.getByLabel(/^Father's name/).fill('Warsame');
  await dialog.getByRole('combobox', { name: 'Sex' }).selectOption('male');
  await dialog.getByLabel('Phone number after +252').first().fill(`63${String(Date.now()).slice(-7)}`);
  await dialog.getByLabel('Region', { exact: true }).selectOption('Gabiley');
  await dialog.getByLabel('District', { exact: true }).selectOption(district);
  await dialog.getByLabel('Nationality', { exact: true }).selectOption({ label: 'Other…' });
  await dialog.getByLabel('Nationality (other)').fill('TEST-Djiboutian');
  await dialog.getByLabel(/^Contact 1 — full name/).fill('TEST-Contact One');
  await dialog.getByLabel('Contact 1 relationship').selectOption('mother');
  await dialog.getByLabel(/^Contact 2 — full name/).fill('TEST-Contact Two');
  await dialog.getByLabel('Contact 2 relationship').selectOption({ label: 'Other…' });
  await dialog.getByLabel('Contact 2 relationship (other)').fill('TEST-neighbour');
  await dialog.getByLabel('Phone number after +252').nth(2).fill('634000111');
  await dialog.getByRole('button', { name: 'Register patient' }).click();
  const duplicateWarning = page.getByRole('alertdialog', { name: 'This patient may already be registered' });
  const record = page.getByRole('dialog').filter({ hasText: 'PATIENT RECORD' });
  await duplicateWarning.or(record).first().waitFor();
  if (await duplicateWarning.isVisible()) await duplicateWarning.getByRole('button', { name: 'Ignore and continue' }).click();
  await expect(record.getByText('TEST-Contact One')).toBeVisible();
  await expect(record.getByText('TEST-Contact Two')).toBeVisible();
  await expect(record.getByText(district).first()).toBeVisible();
  await expect(record.getByText('TEST-Djiboutian')).toBeVisible();
  expect(await visibleErrors(page)).toEqual([]);

  // 3. Admin hides the TEST- district again so it is not offered to real patients.
  const admin = await apiAs('ADMIN');
  const regions = await admin('GET', '/address-regions?all=1');
  const added = regions.find((r) => r.name === 'Gabiley').districts.find((d) => d.name === district);
  await admin('PATCH', `/address-districts/${added.id}`, { active: false });
  const visible = await admin('GET', '/address-regions');
  expect(visible.find((r) => r.name === 'Gabiley').districts.some((d) => d.name === district)).toBe(false);
  expect(problems).toEqual([]);
});
