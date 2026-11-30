// Backlog 2026-11-21 item 3: duplicate patient warning. An existing TEST- patient has a phone;
// reception starts registering someone with a similar name and the same phone ending, sees the
// warning with the reasons, can open the existing patient, or ignore and continue.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag, visibleErrors, watch } from './roles-lib.mjs';

test('registration warns about a likely duplicate and lets reception view it or continue', async ({ page }) => {
  test.skip(!hasCredentials('RECEPTION'), 'TEST- logins not configured');
  const reception = await apiAs('RECEPTION');
  const stamp = tag();
  const digits = `63${String(Date.now()).slice(-7)}`;
  const first = `TEST-Dup${stamp}`;
  const existing = await reception('POST', '/patients', { first_name: first, middle_name: 'Ahmed', last_name: 'Hassan', sex_at_birth: 'male', date_of_birth: '1990-05-01',
    contacts: [{ contact_type: 'phone', contact_value: `+252 ${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5)}`, label: 'Mobile' }] });

  const problems = watch(page);
  await login(page, 'RECEPTION');
  await page.goto('/patients'); await settle(page);

  async function fillForm() {
    await page.getByRole('button', { name: 'Register patient' }).first().click();
    const dialog = page.getByRole('dialog').first();
    await dialog.getByLabel('First name').fill(first);
    await dialog.getByLabel(/^Father's name/).fill('Ahmad'); // spelled differently
    await dialog.getByRole('combobox', { name: 'Sex' }).selectOption('male');
    // Different network prefix, same last 6 digits.
    await dialog.getByLabel('Phone number after +252').first().fill(`65${digits.slice(2)}`);
    return dialog;
  }

  // 1. Banner while typing, popup on Register, View patient opens the existing record.
  let dialog = await fillForm();
  await expect(dialog.getByRole('status').filter({ hasText: 'existing patient looks similar' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Register patient' }).click();
  const popup = page.getByRole('alertdialog', { name: 'This patient may already be registered' });
  const row = popup.locator('li').filter({ hasText: existing.medical_record_number });
  await expect(row).toContainText('Similar name');
  await expect(row).toContainText('Phone ends in the same 6 digits');
  await row.getByRole('button', { name: 'View patient' }).click();
  // Note 12 (2026-11-30): a side panel opens; the form and what was typed stay.
  const peek = page.getByRole('dialog', { name: 'Existing patient' });
  await expect(peek).toContainText(existing.medical_record_number);
  await expect(peek).toContainText('Phone');
  await peek.getByRole('button', { name: 'Back to the form' }).click();
  await popup.getByRole('button', { name: 'Back to the form' }).click();
  await expect(dialog.getByLabel('First name')).toHaveValue(first);
  expect(page.url()).toMatch(/\/patients$/);

  // 2. Ignore and continue registers the new patient anyway.
  // Same person: the panel can leave the form and open the record.
  await dialog.getByRole('button', { name: 'Register patient' }).click();
  await row.getByRole('button', { name: 'View patient' }).click();
  await peek.getByRole('button', { name: /open this record/ }).click();
  await page.waitForURL(new RegExp(`/patients/${existing.id}`));
  await page.goto('/patients'); await settle(page);
  dialog = await fillForm();
  await dialog.getByRole('button', { name: 'Register patient' }).click();
  await popup.getByRole('button', { name: 'Ignore and continue' }).click();
  await expect(page.getByText(/Patient MRN-\d+ registered\./)).toBeVisible();
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});
