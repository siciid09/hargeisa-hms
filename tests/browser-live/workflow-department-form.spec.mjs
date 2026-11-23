// Backlog 2026-11-21 item 7: department form with a type list, placeholders and a suggested code.
// Creates a TEST- department, then deactivates it.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag, visibleErrors, watch } from './roles-lib.mjs';

test('choosing a department type fills the name and suggests a unique code; Other takes free text', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin smoke login not configured');
  const t = tag();
  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/departments'); await settle(page);
  await page.getByRole('button', { name: /Add department/i }).first().click();
  const dialog = page.getByRole('dialog', { name: /Add department/i });
  await expect(dialog.getByPlaceholder('e.g. Paediatrics Ward A')).toBeVisible();
  await dialog.getByLabel('Department type', { exact: true }).selectOption('Paediatrics');
  await expect(dialog.getByLabel(/Department name/)).toHaveValue('Paediatrics');
  await expect(dialog.getByLabel(/Department code/)).toHaveValue(/^PAED(-\d+)?$/);
  await expect(dialog.getByText('Suggested from the type. You can change it.')).toBeVisible();

  // Other: a type that is not listed, code from the name's initials.
  await dialog.getByLabel('Department type', { exact: true }).selectOption({ label: 'Other…' });
  await dialog.getByLabel('Department type (other)').fill('TEST-Wound care');
  await dialog.getByLabel(/Department name/).fill(`TEST-Wound Care Clinic ${t}`);
  const code = await dialog.getByLabel(/Department code/).inputValue();
  expect(code).toMatch(/^TWCC/);
  await dialog.getByRole('button', { name: /^Add department$/i }).click();
  await expect(dialog).toBeHidden();

  const admin = await apiAs('ADMIN');
  const created = (await admin('GET', `/departments?q=${encodeURIComponent(`TEST-Wound Care Clinic ${t}`)}&page=1&limit=5`))[0];
  expect(created.departmentType).toBe('TEST-Wound care');
  expect(created.code).toMatch(/^TWCC/); // re-checked for uniqueness at save time
  await admin('PATCH', `/departments/${created.id}`, { active: false });
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});
