// Backlog 2026-11-22b item 3 / billing decisions 1-2: outpatient services are pay-first. An unpaid
// patient cannot be started until the cashier is paid or the doctor in charge / department head /
// admin allows it with a reason. TEST- data only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

async function testQueue(admin, name, servicePoint) {
  const found = (await admin('GET', `/queues?q=${encodeURIComponent(name)}&limit=10`)).find((q) => q.name === name);
  if (found) return found.servicePoint === servicePoint && found.active ? found : admin('PATCH', `/queues/${found.id}`, { servicePoint, active: true });
  return admin('POST', '/queues', { facilityId: FACILITY, name, servicePoint });
}

test('unpaid walk-in: Not paid tag, start refused, admin allows with a reason, reception cannot', async ({ page }) => {
  test.skip(!['ADMIN', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(300_000);
  const admin = await apiAs('ADMIN');
  const reception = await apiAs('RECEPTION');
  const opd = await testQueue(admin, 'TEST-OPD PayFirst', 'opd');
  // Clear leftovers from earlier runs.
  const before = await admin('GET', `/queues/${opd.id}/board`);
  for (const e of before.entries.filter((x) => ['waiting', 'called'].includes(x.status))) await admin('POST', `/queue-entries/${e.id}/actions/no_show`, {});
  for (const e of before.entries.filter((x) => x.status === 'in_service')) await admin('POST', `/queue-entries/${e.id}/actions/complete`, {}).catch(() => {});
  const { patient, name } = await testPatientWithVisit('TEST-PAY');
  const entry = await reception('POST', `/queues/${opd.id}/entries`, { patientId: patient.id, priority: 'routine' });

  // The receptionist is not allowed to waive payment.
  await expect(reception('POST', '/billing/clearances', { entityType: 'queue_entry', entityId: entry.id, reason: 'TEST- should be refused' })).rejects.toThrow(/doctor in charge, the department head or an administrator/);

  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto(`/queues/work?queue=${opd.id}`); await settle(page);
  const queueSelect = page.getByLabel(/Queue/).first();
  if (await queueSelect.count()) await queueSelect.selectOption(opd.id).catch(() => {});
  await page.getByLabel(/Only my patients/).uncheck().catch(() => {});
  const card = page.locator('li').filter({ hasText: name });
  await expect(card).toContainText(/Not paid/, { timeout: 60_000 });
  await card.getByRole('button', { name: 'Call', exact: true }).click();
  const serving = page.getByRole('region', { name: /consultation|served/i }).locator('li').filter({ hasText: name });
  await serving.getByRole('button', { name: 'Patient arrived' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Not paid' })).toBeVisible();

  await serving.getByRole('button', { name: 'Allow without payment' }).click();
  const dialog = page.getByRole('dialog', { name: 'Allow without payment' });
  await dialog.getByLabel('Reason').fill('TEST- severe pain, family paying now');
  await dialog.getByRole('button', { name: 'Allow' }).click();
  await expect(page.getByRole('status')).toContainText('may be served without payment');
  await expect(serving).toContainText('Allowed unpaid', { timeout: 30_000 });
  await serving.getByRole('button', { name: 'Patient arrived' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Not paid' })).toHaveCount(0);
  await admin('POST', `/queue-entries/${entry.id}/actions/complete`, {});
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon|409/.test(p))).toEqual([]);
});
