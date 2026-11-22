// Staff onboarding in the browser: the admin creates a login for a TEST- staff record from the
// staff profile; the new person must change the temporary password at first sign-in, then gets
// in with the assigned role. The temporary password exists only in test memory.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag, visibleErrors, watch } from './roles-lib.mjs';

test('admin onboards a staff login; first sign-in forces a password change', async ({ page, browser }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin smoke login not configured');
  const admin = await apiAs('ADMIN');
  const t = tag().toLowerCase();
  const staff = await admin('POST', '/staff', { firstName: `TEST-Onboard${t}`, lastName: 'Nurse', displayName: `TEST-Onboard ${t}`, professionalTitle: 'Nurse', employmentStatus: 'active' });
  const email = `test-onboard-${t}@example.com`;

  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto(`/staff/${staff.id}`); await settle(page);
  await page.getByRole('button', { name: 'Create login' }).click();
  const form = page.getByRole('form', { name: 'Create login' });
  await form.getByLabel('Login email').fill(email);
  await form.getByRole('button', { name: 'Generate' }).click();
  const temporary = await form.getByLabel('Temporary password').inputValue();
  expect(temporary.length).toBeGreaterThanOrEqual(10);
  await form.getByLabel('Nurse', { exact: true }).check();
  await form.getByRole('button', { name: 'Create login and assign roles' }).click();
  await expect(page.getByRole('status').filter({ hasText: `Login created for ${email}` })).toBeVisible();
  expect(problems, problems.join('\n')).toEqual([]);

  // First sign-in as the new person.
  const context = await browser.newContext(); const fresh = await context.newPage(); const freshProblems = watch(fresh);
  await fresh.goto('/');
  await fresh.locator('#identifier').fill(email);
  await fresh.locator('#password').fill(temporary);
  await fresh.getByRole('button', { name: 'Sign in' }).click();
  await fresh.waitForURL(/\/change-password/);
  // Going around the form is refused by the server.
  await fresh.goto('/dashboard');
  await fresh.waitForURL(/\/change-password/);
  const newPassword = `Own-${t}-Pass9`;
  await fresh.getByLabel('Temporary password').fill(temporary);
  await fresh.getByLabel('New password', { exact: true }).fill(newPassword);
  await fresh.getByLabel('Repeat new password').fill(newPassword);
  // Backlog 2026-11-22 item 12: every password field has a show/hide (eye) button.
  const eyes = fresh.getByRole('button', { name: 'Show password' });
  await expect(eyes).toHaveCount(3);
  await eyes.nth(1).click();
  await expect(fresh.getByLabel('New password', { exact: true })).toHaveAttribute('type', 'text');
  await fresh.getByRole('button', { name: 'Hide password' }).click();
  await expect(fresh.getByLabel('New password', { exact: true })).toHaveAttribute('type', 'password');
  await fresh.getByRole('button', { name: 'Save and continue' }).click();
  await fresh.waitForURL(/\/dashboard/);
  await expect(fresh.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await expect(fresh.getByRole('link', { name: 'Nursing' })).toBeVisible();
  expect(await visibleErrors(fresh)).toEqual([]);
  expect(freshProblems, freshProblems.join('\n')).toEqual([]);
  await context.close();

  const audit = await admin('GET', `/audit?entityId=${staff.id}&limit=20`);
  const actions = (audit.records ?? audit.items ?? []).map((a) => a.action);
  expect(actions).toEqual(expect.arrayContaining(['staff.login_created', 'staff.user_linked']));
});
