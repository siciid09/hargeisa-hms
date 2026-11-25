// Owner decision 2026-11-25: administrators create ICU units and ICU beds on the ICU page. TEST- only.
import { test, expect } from '@playwright/test';
import { FACILITY, hasCredentials, login, settle, tag, visibleErrors, watch } from './roles-lib.mjs';

test('admin adds an ICU unit and a bed from the ICU page', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin login not configured');
  test.setTimeout(180_000);
  const t = tag();
  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/icu'); await settle(page);
  await page.getByRole('button', { name: 'ICU setup (units and beds)' }).click();
  const setup = page.getByRole('region', { name: 'ICU setup' });
  const unitForm = setup.getByRole('form', { name: 'Add ICU unit' });
  const facility = unitForm.getByLabel('Facility');
  await facility.waitFor({ timeout: 15_000 }).catch(() => undefined); // asked only when there is more than one facility
  if (await facility.count()) await facility.selectOption(FACILITY);
  await unitForm.getByRole('button', { name: 'Add ICU unit' }).click();
  await expect(setup.getByRole('alert')).toContainText('Type a code and a name');
  await unitForm.getByLabel('Unit name').fill(`TEST-ICU ${t}`);
  await unitForm.getByLabel('Unit code').fill(`TEST-ICU-${t}`);
  await unitForm.getByLabel('Type').selectOption('surgical');
  await unitForm.getByLabel('Capacity (beds)').fill('1');
  await unitForm.getByRole('button', { name: 'Add ICU unit' }).click();
  await expect(setup.getByRole('status')).toContainText(`ICU unit TEST-ICU ${t} added`, { timeout: 30_000 });

  await setup.getByRole('listitem').filter({ hasText: `TEST-ICU ${t}` }).getByRole('button', { name: 'Add bed' }).click();
  const bedForm = setup.getByRole('form', { name: 'Add ICU bed' });
  await expect.poll(async () => bedForm.getByLabel('Ward').locator('option').count(), { timeout: 30_000 }).toBeGreaterThan(1);
  await bedForm.getByLabel('Ward').selectOption({ label: 'TEST-ICU Ward' });
  await bedForm.getByLabel('Bed number').fill(`TEST-B${t}`);
  await bedForm.getByLabel('Ventilator').check();
  await bedForm.getByRole('button', { name: 'Add bed' }).click();
  await expect(setup.getByRole('status')).toContainText(`Bed TEST-B${t} added`, { timeout: 30_000 });
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});
