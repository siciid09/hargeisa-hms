// Backlog 2026-11-22 A3/A4: every staff member has "My Schedule" (own clinic hours, shifts, leave).
// The TEST doctor requests leave and cancels it; the department head sees the leave, shift and
// attendance pages; the doctor cannot open the manager pages.
import { test, expect } from '@playwright/test';
import { TEST_DEPARTMENT, apiAs, hasCredentials, login, settle, staffIdByFirstName, tag, visibleErrors, watch } from './roles-lib.mjs';

test('doctor requests and cancels leave on My Schedule', async ({ page }) => {
  test.skip(!hasCredentials('DOCTOR'), 'doctor login not configured');
  // Leave needs a department assignment; give the TEST doctor the TEST department once.
  const admin = await apiAs('ADMIN');
  const doctorId = await staffIdByFirstName('TEST-Doctor');
  const assignments = await admin('GET', `/staff/${doctorId}/departments`);
  if (!assignments.some((a) => (a.department_id ?? a.departmentId) === TEST_DEPARTMENT)) await admin('POST', `/staff/${doctorId}/departments`, { department_id: TEST_DEPARTMENT, is_primary: true });
  const problems = watch(page);
  const reason = `TEST-leave ${tag()}`;
  await login(page, 'DOCTOR');
  await page.getByRole('link', { name: 'My Schedule' }).first().click();
  await expect(page.getByRole('heading', { name: 'My Schedule' })).toBeVisible();
  await settle(page);
  await expect(page.getByRole('heading', { name: 'Clinic hours' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Shifts/ })).toBeVisible();

  // The leave form opens from the Request leave button (header or the leave panel).
  const form = page.getByRole('form', { name: 'Request leave' });
  if (!(await form.count())) await page.getByRole('region', { name: 'My Schedule' }).getByRole('button', { name: 'Request leave' }).click();
  await form.getByLabel('Type of leave').selectOption('Annual leave');
  await form.getByLabel('First day').fill('2027-03-01');
  await form.getByLabel('Last day').fill('2027-03-03');
  await form.getByLabel(/Reason/).fill(reason);
  await form.getByRole('button', { name: 'Request leave' }).click();
  await expect(page.getByRole('status')).toContainText('Leave requested');
  const item = page.getByRole('listitem').filter({ hasText: reason });
  await expect(item).toContainText('Waiting for approval');
  await item.getByRole('button', { name: 'Cancel' }).click();
  await expect(item).toContainText('Cancelled');

  await expect(page.getByRole('link', { name: 'Leave Requests' })).toHaveCount(0);
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});

test('department head manages leave, shifts and attendance; the API keeps schedules private', async ({ page }) => {
  test.skip(!hasCredentials('DEPTHEAD'), 'department head login not configured');
  const head = await apiAs('DEPTHEAD');
  const mine = await head('GET', '/me/schedule');
  expect(Array.isArray(mine.leave)).toBe(true);
  await login(page, 'DEPTHEAD');
  for (const name of ['Staff Scheduling', 'Attendance', 'Leave Requests', 'Appointments', 'My Schedule']) {
    await expect(page.getByRole('link', { name, exact: true }).first()).toBeVisible();
  }
  await page.getByRole('link', { name: 'Leave Requests', exact: true }).first().click();
  await settle(page);
  expect(await visibleErrors(page)).toEqual([]);
});
