// Fix notes 2026-11-24 A: My Queue shows each role only the queues it works, names the queue it is
// on, shows "Call next" in the Waiting column when someone waits, and tells a role with no queue
// of its own to ask admin. TEST- queues and patients only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, staffIdByFirstName, testPatientWithVisit } from './roles-lib.mjs';

async function testQueue(admin, name, servicePoint) {
  const found = (await admin('GET', `/queues?q=${encodeURIComponent(name)}&limit=10`)).find((q) => q.name === name);
  if (found) return found.servicePoint === servicePoint && found.active ? found : admin('PATCH', `/queues/${found.id}`, { servicePoint, active: true });
  return admin('POST', '/queues', { facilityId: FACILITY, name, servicePoint });
}

test('doctor: only OPD/emergency queues, the queue is named, Call next shows when someone waits', async ({ page }) => {
  test.skip(!['ADMIN', 'DOCTOR'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const admin = await apiAs('ADMIN');
  const opd = await testQueue(admin, 'TEST-OPD Clinic', 'opd');
  await testQueue(admin, 'TEST-Laboratory', 'laboratory');
  const { patient } = await testPatientWithVisit('TEST-MYQ');
  const doctorStaffId = await staffIdByFirstName('TEST-Doctor');
  const entry = await admin('POST', `/queues/${opd.id}/entries`, { patientId: patient.id, assignedStaffId: doctorStaffId ?? null });

  // A remembered lab queue from an earlier visit must not be what the doctor lands on.
  await login(page, 'DOCTOR');
  const lab = (await admin('GET', '/queues?q=TEST-Laboratory&limit=5')).find((q) => q.name === 'TEST-Laboratory');
  await page.evaluate((id) => window.localStorage.setItem('hms.workQueue', id), lab.id);
  await page.goto('/queues/work'); await settle(page);
  const options = await page.getByRole('combobox', { name: 'Queue', exact: true }).locator('option').allTextContents();
  expect(options.length).toBeGreaterThan(0);
  for (const o of options) expect(o).toMatch(/OPD|Emergency/);
  await page.getByRole('combobox', { name: 'Queue', exact: true }).selectOption(opd.id);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('My Queue: TEST-OPD Clinic');
  const waitingColumn = page.getByRole('region', { name: 'Waiting' });
  await expect(waitingColumn.getByRole('button', { name: /Call next \(\d+ waiting\)/ })).toBeVisible();
  await page.getByLabel('Show all queues').check();
  expect((await page.getByRole('combobox', { name: 'Queue', exact: true }).locator('option').allTextContents()).some((o) => /Laboratory/.test(o))).toBe(true);
  await admin('POST', `/queue-entries/${entry.id}/actions/no_show`, {});
});

test('a role with no queue of its own sees "ask admin", not an empty screen', async ({ page }) => {
  test.skip(!['ADMIN', 'RADIOLOGY'].every(hasCredentials), 'TEST- logins not configured');
  const admin = await apiAs('ADMIN');
  const radiologyQueues = (await admin('GET', '/queues?active=true&servicePoint=radiology&limit=10'));
  test.skip(radiologyQueues.length > 0, 'a radiology queue exists, so radiology has a queue of its own');
  await login(page, 'RADIOLOGY');
  await page.goto('/queues/work'); await settle(page);
  await expect(page.getByRole('note')).toContainText('You are not assigned to a clinic queue — ask admin.');
  await expect(page.getByRole('button', { name: 'Call next', exact: true })).toHaveCount(0);
});
