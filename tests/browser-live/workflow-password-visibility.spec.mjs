// Backlog 2026-11-22 item 12: Settings → Security has an eye (show/hide) button on the current,
// new and confirm password fields. Nothing is submitted.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle } from './roles-lib.mjs';

test('settings password fields can be shown and hidden', async ({ page }) => {
  test.skip(!hasCredentials('DOCTOR'), 'doctor login not configured');
  await login(page, 'DOCTOR');
  await page.goto('/settings'); await settle(page);
  await page.getByRole('button', { name: /^Security/ }).first().click();
  const fields = ['Current password', 'New password', 'Confirm new password'];
  await expect(page.getByRole('button', { name: 'Show password' })).toHaveCount(3);
  for (const [index, label] of fields.entries()) {
    const input = page.getByLabel(label, { exact: true });
    await input.fill('TEST-secret-123');
    await expect(input).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Show password' }).nth(index).click();
    await expect(input).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Hide password' }).click();
    await expect(input).toHaveAttribute('type', 'password');
  }

  // Backlog 2026-11-22b item 1: one rule, shown on screen and enforced by the server.
  await expect(page.getByText('At least 10 characters, with letters and digits.').first()).toBeVisible();
  const doctor = await apiAs('DOCTOR');
  await expect(doctor('POST', '/profile/password', { currentPassword: 'TEST-not-used-1', newPassword: 'abc12345', confirmPassword: 'abc12345' })).rejects.toThrow(/10 characters/);
});
