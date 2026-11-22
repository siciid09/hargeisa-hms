// Backlog 2026-11-21 item 10: Medical Gas redesign. In the TEST facility the admin walks the
// setup steps (service -> system -> component -> checklist), junk input is refused, and an
// inspection with readings outside the checklist limits is flagged and finalized.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, visibleErrors, watch } from './roles-lib.mjs';

test('step-by-step medical gas setup with validation and an inspection', async ({ page }, testInfo) => {
  test.skip(!hasCredentials('ADMIN'), 'admin smoke login not configured');
  const t = tag();
  // A TEST- gas (deactivated at the end) so no real hospital gas list is changed.
  const admin = await apiAs('ADMIN');
  for (const old of await admin('GET', '/medical-gas/gas-types?facilityId=' + FACILITY)) if (String(old.code).startsWith('TEST-')) await admin('PATCH', `/gas-types/${old.id}`, { active: false });
  const gas = await admin('POST', '/gas-types', { code: `TEST-O2-${t}`, name: `TEST-Oxygen ${t}`, unit: 'L', active: true });
  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/medical-gas'); await settle(page);
  await page.locator('select').filter({ has: page.locator(`option[value="${FACILITY}"]`) }).first().selectOption(FACILITY); await settle(page);
  await expect(page.getByRole('region', { name: 'Setup steps' })).toBeVisible();

  // Step 1: junk name refused, then a real service.
  await page.getByRole('region', { name: 'Setup steps' }).getByRole('button', { name: /Gases & services/ }).click();
  const service = page.getByRole('form', { name: 'Add a service' });
  await service.locator('select').nth(1).selectOption({ label: `TEST-Oxygen ${t}` });
  await expect(service.getByLabel(/Service code/)).toHaveValue(`TEST-O2-${t}-MAIN`);
  await service.getByLabel(/Service name/).fill('sgfsdfgh');
  await service.getByLabel(/Service code/).fill(`TEST-O2-${t}`);
  await service.getByRole('button', { name: 'Add service' }).click();
  await expect(service.getByRole('alert')).toContainText('real name');
  await service.getByLabel(/Service name/).fill(`TEST-Oxygen pipeline ${t}`);
  await service.getByRole('button', { name: 'Add service' }).click();
  await expect(page.getByRole('status')).toContainText('Service added.');

  // Step 2: system.
  await page.getByRole('region', { name: 'Setup steps' }).getByRole('button', { name: /Systems/ }).click();
  const system = page.getByRole('form', { name: 'Add a system' });
  await system.getByLabel('Service it supplies').selectOption({ label: `TEST-Oxygen pipeline ${t}` });
  await system.getByLabel('System name').fill(`TEST-Oxygen plant ${t}`);
  await system.getByLabel('Role').selectOption('Main supply');
  await system.getByLabel(/Equipment tag/).fill('bad tag!');
  await system.getByRole('button', { name: 'Add system' }).click();
  await expect(system.getByRole('alert')).toContainText('Equipment tag');
  await system.getByLabel(/Equipment tag/).fill(`VIE-${t}`);
  await system.getByLabel('Where is it?').fill('TEST plant room');
  await system.getByRole('button', { name: 'Add system' }).click();
  await expect(page.getByRole('status')).toContainText('System added.');
  await expect(page.getByText(`TEST-Oxygen plant ${t}`).first()).toBeVisible();
  await expect(page.locator('li').filter({ hasText: `TEST-Oxygen plant ${t}` }).getByText('Being set up')).toBeVisible();

  // Step 3: component.
  await page.getByRole('region', { name: 'Setup steps' }).getByRole('button', { name: /Components/ }).click();
  const component = page.getByRole('form', { name: 'Add a component' });
  await component.getByLabel('System').selectOption({ label: `TEST-Oxygen plant ${t}` });
  await component.getByLabel('What is it?').selectOption('valve_control');
  await component.getByLabel('Where is it?').fill('TEST ward 3 corridor');
  await component.getByRole('button', { name: 'Add component' }).click();
  await expect(page.getByRole('status')).toContainText('Component added.');

  // Step 4: checklist with a number check (with limits) and a yes/no check.
  await page.getByRole('region', { name: 'Setup steps' }).getByRole('button', { name: /Inspection checklists/ }).click();
  const checklist = page.getByRole('form', { name: 'New checklist' });
  await checklist.getByLabel('For which service').selectOption({ label: `TEST-Oxygen pipeline ${t}` });
  await checklist.getByLabel('Checklist name').fill(`TEST-Weekly oxygen check ${t}`);
  await checklist.getByLabel('Checklist code').fill(`TEST-CL-${t}`);
  await checklist.getByLabel('Version of your procedure').fill('TEST v1');
  await checklist.getByLabel('Check 1 name').fill('Pipeline pressure');
  await checklist.getByRole('button', { name: 'Save checklist' }).click();
  await expect(checklist.getByRole('alert')).toContainText('unit');
  await checklist.getByLabel('Check 1 unit').fill('kPa');
  await checklist.getByLabel('Check 1 lowest').fill('380');
  await checklist.getByLabel('Check 1 highest').fill('420');
  await checklist.getByRole('button', { name: '+ Add a check' }).click();
  await checklist.getByLabel('Check 2 name').fill('Alarm panel lit');
  await checklist.getByLabel('Check 2 kind').selectOption('yes_no');
  await checklist.getByRole('button', { name: 'Save checklist' }).click();
  await expect(page.getByRole('status')).toContainText('Checklist saved.');

  // Inspection with an out-of-limit reading, then finalize.
  await page.getByRole('navigation', { name: 'Medical gas sections' }).getByRole('button', { name: /Inspections/ }).click();
  const inspection = page.getByRole('form', { name: 'Record an inspection' });
  await inspection.getByLabel('System').selectOption({ label: `TEST-Oxygen plant ${t}` });
  await inspection.getByLabel('Checklist').selectOption({ label: `TEST-Weekly oxygen check ${t} · TEST V1` }).catch(async () => inspection.getByLabel('Checklist').selectOption({ index: 1 }));
  await inspection.getByLabel(/Pipeline pressure/).fill('350');
  await inspection.getByLabel(/Alarm panel lit/).selectOption('yes');
  await inspection.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toContainText('Inspection saved as a draft');
  const record = page.locator('li').filter({ hasText: `TEST-Oxygen plant ${t}` }).filter({ hasText: 'Draft' }).first();
  await expect(record).toContainText('Outside your limits: Pipeline pressure: 350 kPa');
  await record.getByLabel('Inspection result').selectOption('requires_action');
  await record.getByRole('button', { name: 'Finalize' }).click();
  await expect(page.getByRole('status')).toContainText('Inspection finalized.');
  await page.screenshot({ path: testInfo.outputPath('medical-gas.png'), fullPage: true });

  await admin('PATCH', `/gas-types/${gas.id}`, { active: false });
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});
