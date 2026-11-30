// Fix notes 2026-11-24 G7/G8: Edit patient has the same fields as Add patient (phone, address and
// emergency contacts are shown, prefilled and saved), and pressing Enter in a field does not save.
// TEST- patient only.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag, watch } from './roles-lib.mjs';

test('edit patient: contacts prefilled and saved; Enter does not submit', async ({ page }) => {
  test.skip(!hasCredentials('RECEPTION'), 'reception login not configured');
  test.setTimeout(240_000);
  const reception = await apiAs('RECEPTION');
  const created = await reception('POST', '/patients', {
    first_name: `TEST-EDIT${tag()}`, middle_name: 'Ali', sex_at_birth: 'female', date_of_birth: '1992-02-02',
    contacts: [{ contact_type: 'phone', contact_value: '+252 63 400 1111', label: 'Mobile' }],
    emergency_contacts: [{ full_name: 'TEST-Brother One', relationship_type: 'brother', phone: '+252 63 400 2222' }],
  });
  const problems = watch(page);
  await login(page, 'RECEPTION');
  await page.goto(`/patients?patientId=${created.id}&edit=1`); await settle(page);
  const dialog = page.getByRole('dialog', { name: 'Edit patient details' });
  await expect(dialog.getByLabel(/^Contact 1 — full name/)).toHaveValue('TEST-Brother One');
  const phone = dialog.getByLabel('Phone number after +252').first();
  await expect(phone).toHaveValue(/63\s?400\s?1111/);

  // Enter in a field must not save.
  await dialog.getByLabel(/^Contact 1 — full name/).fill('TEST-Sister Two');
  await dialog.getByLabel(/^Contact 1 — full name/).press('Enter');
  await page.waitForTimeout(1500);
  await expect(dialog).toBeVisible();

  const digits = `63${String(Date.now()).slice(-7)}`; // unique: a phone another patient has asks first (note 11)
  await phone.fill(digits);
  await dialog.getByLabel('Contact 1 relationship').selectOption('sister');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Patient details saved.').or(page.getByRole('status').filter({ hasText: 'saved' })).first()).toBeVisible({ timeout: 30_000 });

  const contacts = await reception('GET', `/patients/${created.id}/contacts`);
  expect(contacts.filter((c) => c.active).map((c) => c.contact_value)).toEqual([`+252 ${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5)}`]);
  const relatives = await reception('GET', `/patients/${created.id}/relatives`);
  expect(relatives.filter((r) => r.active && r.is_emergency_contact).map((r) => `${r.full_name}/${r.relationship_type}`)).toEqual(['TEST-Sister Two/sister']);
  expect(problems).toEqual([]);
});
