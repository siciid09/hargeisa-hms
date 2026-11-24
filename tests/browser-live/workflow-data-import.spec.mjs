// 2026-11-24: Settings > Import data. A filled-in template (TEST- data only, TEST- facility) is
// checked (nothing saved), imported, and importing it again skips every row. A bad file is caught
// by the check and cannot be imported. TEST- prices only, never real ones.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag } from './roles-lib.mjs';
import { writeXlsx } from '../../src/lib/xlsx-writer.ts';

const FACILITY_CODE = 'TEST-FAC-001';

function workbook(t, { bad = false } = {}) {
  const sheet = (name, headers, ...rows) => ({ name, rows: [headers, headers.map(() => 'hint'), ...rows] });
  return writeXlsx([
    sheet('Departments', ['Facility code*', 'Department code*', 'Department name*', 'Department type', 'Parent department code', 'Description'],
      [bad ? 'NO-SUCH-FACILITY' : FACILITY_CODE, `TD${t}`, `TEST-Import Dept ${t}`, 'Paediatrics', '', 'TEST- import']),
    sheet('Wards and beds', ['Facility code*', 'Department code', 'Ward code*', 'Ward name*', 'Ward type', 'Room number*', 'Room type', 'Bed number*', 'Bed type'],
      [FACILITY_CODE, `TD${t}`, `TW${t}`, `TEST-Import Ward ${t}`, 'paediatric', '1', 'general', '1-A', 'standard'],
      [FACILITY_CODE, `TD${t}`, `TW${t}`, `TEST-Import Ward ${t}`, 'paediatric', '1', 'general', '1-B', 'standard']),
    sheet('Staff', ['Employee number*', 'First name*', "Father's name", "Grandfather's name", 'Sex', 'Date of birth', 'Phone', 'Email', 'Professional title', 'Department code', 'Job title', 'Hire date', 'Licence number', 'Licence expiry', 'Role code', 'Create login (yes/no)', 'Login email'],
      [`TEST-E${t}`, `TEST-Imported${t}`, 'Nurse', 'Plan', 'Female', '14/03/1990', '+252 63 400 1234', '', 'Registered Nurse', `TD${t}`, 'Ward nurse', '01/01/2024', '', '', 'nurse', 'yes', `test-import-${t.toLowerCase()}@example.com`]),
    sheet('Prices', ['Service code*', 'Service name*', 'Category*', 'Price (USD)*', 'Effective from'],
      [`TEST-IMP-${t}`, `TEST- Imported service ${t}`, 'other', '1.25', '']),
    sheet('Medicines and stock', ['Medicine code*', 'Generic name*', 'Brand name', 'Strength', 'Dosage form', 'Route', 'Stock unit*', 'Stock category', 'Facility code*', 'Pharmacy location code*', 'Pharmacy location name', 'Batch number', 'Expiry date', 'Quantity', 'Unit cost (USD)'],
      [`TEST-M${t}`, `TEST-Importcillin ${t}`, '', '250 mg', 'tablet', 'oral', 'tablet', 'antibiotics', FACILITY_CODE, `TEST-PH${t}`, `TEST-Pharmacy ${t}`, `TEST-B${t}`, '30/06/2028', '40', '0.10']),
    sheet('Lab tests', ['Test code*', 'Test name*', 'Category', 'Specimen type', 'Unit', 'Reference range', 'Turnaround (minutes)', 'Price (USD)'],
      [`TEST${t}`, `TEST- Imported test ${t}`, 'TEST', 'Blood', 'g/dL', '12-16', '60', '2.00']),
  ]);
}

test('import: check (nothing saved), import, re-import skips; a bad file is caught', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin login not configured');
  test.setTimeout(300_000);
  const t = tag();
  await login(page, 'ADMIN');
  await page.goto('/settings'); await settle(page);
  await page.getByRole('button', { name: /Import data/ }).first().click();
  const panel = page.getByRole('region', { name: 'Data import' });
  const file = panel.getByLabel('Filled-in Excel file');

  // 1. A bad facility code: the check reports it and Import stays disabled.
  await file.setInputFiles({ name: 'bad.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook(t, { bad: true }) });
  await panel.getByRole('button', { name: 'Check file' }).click();
  await expect(panel.getByRole('status')).toContainText(/Check found \d+ row\(s\) to fix/);
  await expect(panel).toContainText('Facility "NO-SUCH-FACILITY" was not found.');
  await expect(panel.getByRole('button', { name: 'Import' })).toBeDisabled();

  // 2. The good file: check passes and nothing is saved yet.
  await file.setInputFiles({ name: 'good.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook(t) });
  await panel.getByRole('button', { name: 'Check file' }).click();
  await expect(panel.getByRole('status')).toContainText('Check passed', { timeout: 90_000 });
  const admin = await apiAs('ADMIN');
  expect((await admin('GET', `/lab-test-catalog?code=TEST${t}&page=1&limit=5`).then((r) => (r.items ?? r).filter((x) => x.code === `TEST${t}`)))).toHaveLength(0);

  // 3. Import: everything is created; the new login's temporary password is shown once.
  await panel.getByRole('button', { name: 'Import' }).click();
  await expect(panel.getByRole('status')).toContainText('Import finished', { timeout: 120_000 });
  await expect(panel.getByRole('status')).not.toContainText('not imported');
  await expect(panel).toContainText('Temporary passwords — shown only now');
  await expect(panel.locator('td.font-mono').first()).toHaveText(/^Hgh-[A-Za-z]{4}\d{4}$/);
  const test1 = (await admin('GET', `/lab-test-catalog?code=TEST${t}&page=1&limit=5`)); const lab = (test1.items ?? test1).find((x) => x.code === `TEST${t}`);
  expect(lab?.price).toBe(2);
  const staff = await admin('GET', `/staff?q=TEST-Imported${t}&page=1&limit=5`);
  expect((staff ?? []).length).toBe(1);

  // 4. Importing the same file again skips every row.
  await panel.getByRole('button', { name: 'Check file' }).click();
  await expect(panel.getByRole('status')).toContainText('Check passed', { timeout: 90_000 });
  await expect(panel.getByRole('listitem').filter({ hasText: 'Departments' })).toContainText('1 skipped');
  await expect(panel.getByRole('listitem').filter({ hasText: 'Wards and beds' })).toContainText('2 skipped');
  await expect(panel.getByRole('listitem').filter({ hasText: 'Staff' })).toContainText('1 skipped');
  await expect(panel.getByRole('listitem').filter({ hasText: 'Medicines and stock' })).toContainText('1 skipped');
});
