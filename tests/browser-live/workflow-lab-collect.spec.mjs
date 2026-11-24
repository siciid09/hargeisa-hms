// Fix notes 2026-11-24 B: a lab order gets a "Collect specimen" button. It fills in the patient and
// the order's tests, records collection in one step, and opens the new tube code and label. The
// order then shows the code instead of the button. TEST- patient and TEST- catalog test only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('lab order -> Collect specimen -> tube code and label; the order shows the code', async ({ page }) => {
  test.skip(!['ADMIN', 'LAB'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const admin = await apiAs('ADMIN');
  const { name, patient, encounter } = await testPatientWithVisit('TEST-COLLECT');
  const catalog = await admin('GET', '/lab-test-catalog?active=true&q=TEST&page=1&limit=50');
  const labTest = (catalog.items ?? catalog).find((t) => String(t.code).startsWith('TEST') && t.active !== false);
  test.skip(!labTest, 'no TEST- lab test in the catalog');
  const request = await admin('POST', '/service-requests', { facilityId: FACILITY, patientId: patient.id, encounterId: encounter?.id ?? null, requestType: 'laboratory', category: 'laboratory', serviceName: `${labTest.code} ${labTest.name}`, status: 'active', intent: 'order' });
  const order = await admin('POST', '/lab-orders', { serviceRequestId: request.id, patientId: patient.id, encounterId: encounter?.id ?? null, testIds: [labTest.id], specimenRequired: true, instructions: 'TEST- collect flow' });
  await admin('POST', `/lab-orders/${order.id}/submit`, {});

  const problems = watch(page);
  await login(page, 'LAB');
  await page.goto('/laboratory'); await settle(page);
  await page.getByRole('navigation', { name: 'Laboratory sections' }).getByRole('button', { name: 'Orders' }).click();
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).not.toContainText('No linked request');
  await row.getByRole('button', { name: `Collect specimen for ${name}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Collect specimen' });
  await expect(dialog).toContainText(name);
  const type = dialog.getByLabel(/Specimen type/);
  if (!(await type.inputValue())) await type.selectOption('Blood');
  await dialog.getByRole('button', { name: 'Collect', exact: true }).click();

  // The specimen opens with its code, its label, and collection already recorded.
  const detail = page.getByRole('dialog', { name: 'Specimen', exact: true });
  const code = (await detail.locator('.lab-specimen-code-lg').textContent({ timeout: 30_000 })).trim();
  expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ]{3}[2-9]{3}$/);
  await expect(detail.getByLabel('Tube label preview')).toContainText(name);
  await expect(detail.getByRole('button', { name: 'Receive specimen' })).toBeVisible();
  await detail.getByRole('button', { name: 'Close Specimen' }).click();

  await page.getByRole('navigation', { name: 'Laboratory sections' }).getByRole('button', { name: 'Orders' }).click();
  await expect(page.getByRole('row').filter({ hasText: name })).toContainText(code);
  await expect(page.getByRole('row').filter({ hasText: name }).getByRole('button', { name: /Collect specimen/ })).toHaveCount(0);
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});
