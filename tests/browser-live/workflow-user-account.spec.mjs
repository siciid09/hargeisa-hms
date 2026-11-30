// Backlog 2026-11-21 item 5: an administrator manages a TEST- account in Users & Access:
// edits the name and phone, changes a role's end date, suspends (sign-in is refused at once),
// reactivates, sets a temporary password (next sign-in must change it), and sees the history.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag, visibleErrors, watch } from './roles-lib.mjs';

const API = `${process.env.HMS_BASE_URL ?? 'http://localhost:3000'}/api/v1`;
async function signIn(identifier, password) {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || !body.success) return { ok: false, status: r.status };
  const context = await fetch(`${API}/auth/context`, { headers: { Authorization: `Bearer ${body.data.accessToken}` } });
  return { ok: context.ok, status: context.status, mustChange: Boolean(body.data.mustChangePassword ?? body.data.passwordChangeRequired) || context.status === 403 };
}

test('admin edits, suspends, reactivates and resets a TEST- account; history shows each step', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin smoke login not configured');
  const admin = await apiAs('ADMIN');
  const t = tag().toLowerCase();
  const staff = await admin('POST', '/staff', { firstName: `TEST-Acct${t}`, lastName: 'Clerk', displayName: `TEST-Acct ${t}`, professionalTitle: 'Nurse', employmentStatus: 'active' });
  const roles = await admin('GET', '/roles?active=true&page=1&limit=100');
  const nurseRole = roles.find((r) => r.code === 'nurse');
  const email = `test-acct-${t}@example.com`;
  const password = `Start-${t}-Pass7`;
  await admin('POST', `/staff/${staff.id}/login`, { email, temporaryPassword: password, roleIds: [nurseRole.id] });
  // Not testing first sign-in here: the onboarding spec does. Put the account in a known state.
  const appUser = (await admin('GET', `/users?q=${encodeURIComponent(`TEST-Acct${t}`)}&page=1&limit=5`))[0];

  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/users-access'); await settle(page);
  await page.getByPlaceholder(/Search users/).fill(`TEST-Acct${t}`);
  await page.getByRole("row").filter({ hasText: email }).getByRole("button", { name: "View" }).click();
  const drawer = page.getByRole('dialog', { name: 'User details' });

  // Edit name and phone.
  await drawer.getByRole('button', { name: 'Edit name and phone' }).click();
  const edit = drawer.getByRole('form', { name: 'Edit name and phone' });
  await edit.getByLabel('First name').fill(`TEST-Amina${t}`);
  await edit.getByLabel(/Father/).fill('Ahmed');
  await edit.getByLabel('Phone').fill('+252 63 400 0000');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(drawer.getByRole('status').filter({ hasText: 'Name and phone saved.' })).toBeVisible();
  await expect(drawer.getByRole('heading', { name: `TEST-Amina${t} Ahmed` })).toBeVisible();

  // Role end date.
  await drawer.getByRole('button', { name: 'Change dates' }).first().click();
  const end = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
  await drawer.getByRole('form', { name: 'Role dates' }).getByLabel('Ends').fill(end);
  await drawer.getByRole('button', { name: 'Save dates' }).click();
  await expect(drawer.getByText('Nurse dates saved.')).toBeVisible();

  // Suspend: sign-in is refused straight away.
  await drawer.getByRole('button', { name: 'Suspend account' }).click();
  await drawer.getByRole('form', { name: 'Suspend account' }).getByLabel(/Reason/).fill('TEST- walkthrough');
  await drawer.getByRole('button', { name: 'Suspend now' }).click();
  await expect(drawer.getByRole('status').filter({ hasText: 'Account suspended' })).toBeVisible();
  expect((await signIn(email, password)).ok).toBe(false);

  // Reactivate, then set a temporary password.
  await drawer.getByRole('button', { name: 'Reactivate account' }).click();
  await expect(drawer.getByRole('status').filter({ hasText: 'Account reactivated' })).toBeVisible();
  await drawer.getByRole('button', { name: 'Set temporary password' }).click();
  const temporary = await drawer.getByRole('form', { name: 'Set temporary password' }).getByLabel('Temporary password').inputValue();
  await drawer.getByRole('button', { name: 'Set password' }).click();
  await expect(drawer.getByRole('status').filter({ hasText: 'Temporary password set' })).toBeVisible();
  const afterReset = await signIn(email, temporary);
  expect(afterReset.ok).toBe(false); // must change the password before using the system
  expect(afterReset.status).not.toBe(401);

  // History lists every step.
  const history = drawer.getByRole('list', { name: 'Account history' });
  for (const label of ['Temporary password set', 'Account reactivated', 'Account suspended', 'Role dates or scope changed', 'Name or phone changed']) {
    await expect(history.getByText(label).first()).toBeVisible();
  }
  await expect(drawer.getByText('Not every staff member needs a login.')).toBeVisible();
  expect(appUser.id).toBeTruthy();
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});
