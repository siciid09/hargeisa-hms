// Owner decisions 2026-11-25 (migration 20261202): who can use Blood Bank, Ambulance and Medical Gas.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle } from './roles-lib.mjs';

const sections = (page) => page.getByRole('navigation', { name: 'Blood Bank sections' }).or(page.getByRole('tablist', { name: 'Blood Bank sections' }));

test('blood bank: lab, nurse and doctor see their parts', async ({ page }) => {
  test.skip(!['LAB', 'NURSE', 'DOCTOR'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  await login(page, 'LAB');
  await page.goto('/blood-bank'); await settle(page);
  for (const name of ['Donors', 'Donations & screening', 'Crossmatch', 'Issue & receipt', 'Requests']) await expect(sections(page).getByRole('button', { name, exact: true }).or(sections(page).getByRole('tab', { name, exact: true })).first()).toBeVisible();
  await login(page, 'NURSE');
  await page.goto('/blood-bank'); await settle(page);
  for (const name of ['Transfusions', 'Bedside checks', 'Monitoring', 'Reactions']) await expect(sections(page).getByRole('button', { name, exact: true }).or(sections(page).getByRole('tab', { name, exact: true })).first()).toBeVisible();
  await expect(sections(page).getByRole('button', { name: 'Donors', exact: true })).toHaveCount(0);
  await login(page, 'DOCTOR');
  await page.goto('/blood-bank'); await settle(page);
  await expect(sections(page).getByRole('button', { name: 'Requests', exact: true }).or(sections(page).getByRole('tab', { name: 'Requests', exact: true })).first()).toBeVisible();
});

test('ambulance: reception dispatches; the driver records trips and checks but cannot dispatch', async ({ page }) => {
  test.skip(!['RECEPTION', 'DRIVER'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  await login(page, 'RECEPTION');
  await page.goto('/transport'); await settle(page);
  await expect(page.getByRole('button', { name: 'New request' })).toBeVisible();
  await login(page, 'DRIVER');
  await page.goto('/transport'); await settle(page);
  await expect(page.getByRole('button', { name: 'New request' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Fleet' }).click();
  await expect(page.getByRole('button', { name: 'Record check' }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Manage crew' })).toHaveCount(0);
  // The driver records a daily check.
  await page.getByRole('button', { name: 'Record check' }).first().click();
  const check = page.getByRole('dialog').last();
  await check.getByRole('combobox', { name: /Check result/ }).selectOption({ label: 'Passed' }).catch(async () => check.locator('select').first().selectOption({ label: 'Passed' }));
  await check.getByRole('textbox', { name: /Notes/ }).fill('TEST- daily check by driver').catch(() => undefined);
  await check.getByRole('button', { name: 'Save check' }).click();
  await expect(page.getByText(/check saved|saved/i).first()).toBeVisible({ timeout: 30_000 });
  // The server refuses dispatch for the driver even if called directly.
  const driver = await apiAs('DRIVER');
  const requests = await driver('GET', `/ambulance-requests?facilityId=${FACILITY}&page=1&limit=5`);
  const one = (requests.items ?? requests)[0];
  expect(one, 'a TEST- request exists on the TEST facility (guide ambulance walk)').toBeTruthy();
  await expect(driver('POST', `/ambulance-requests/${one.id}/dispatch`, { ambulanceId: '00000000-0000-4000-8000-000000000000' })).rejects.toThrow(/-> 403/);
});

test('medical gas: a nurse can report a fault; facilities can do setup and inspections', async ({ page }) => {
  test.skip(!['NURSE', 'FACILITIES'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  await login(page, 'NURSE');
  await page.goto('/medical-gas'); await settle(page);
  await page.getByLabel('Facility').selectOption(FACILITY); await settle(page); // TEST facility with TEST gas systems
  await expect(page.getByRole('region', { name: 'Setup steps' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Faults & alarms' }).click();
  await expect(page.getByText('Report a fault or alarm')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add service' })).toHaveCount(0);
  await login(page, 'FACILITIES');
  await page.goto('/medical-gas'); await settle(page);
  await expect(page.getByRole('button', { name: 'Add service' })).toBeVisible();
  await page.getByRole('button', { name: 'Inspections' }).click();
  await expect(page.getByText(/Record an inspection|Add a system first/).first()).toBeVisible();
});
