// Supabase Auth settings (2026-11-28): require current password + secure password change.
// The TEST-Driver changes their password in Settings → Security, signs in with it, then changes it
// back, so .env.local stays valid. Passwords are never printed.
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, watch } from './roles-lib.mjs';

const env = Object.fromEntries(readFileSync(new URL('../../.env.local', import.meta.url), 'utf8').split(/\r?\n/)
  .map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, '')]));

async function changePassword(page, current, next) {
  await page.goto('/settings'); await settle(page);
  await page.getByRole('button', { name: /Security/ }).first().click();
  await page.getByLabel('Current password', { exact: true }).fill(current);
  await page.getByLabel('New password', { exact: true }).fill(next);
  await page.getByLabel('Confirm new password', { exact: true }).fill(next);
  await page.getByRole('button', { name: /Change password|Update password|Save/ }).first().click();
}

test('settings: change password with the current one, then change it back', async ({ page }) => {
  test.skip(!hasCredentials('DRIVER'), 'driver login not configured');
  test.setTimeout(240_000);
  const problems = watch(page);
  const original = env.TEST_LOGIN_DRIVER_PASSWORD;
  const temporary = `Tst-${randomBytes(9).toString('base64url')}7b`;
  await login(page, 'DRIVER');
  // A wrong current password is refused in plain words.
  await changePassword(page, 'Wrong-pass-123', temporary);
  await expect(page.getByText('Current password is incorrect.')).toBeVisible({ timeout: 30_000 });
  await changePassword(page, original, temporary);
  await expect(page.getByText('Password updated')).toBeVisible({ timeout: 30_000 });
  // Sign in with the new password, then put the original back.
  await page.evaluate(() => sessionStorage.removeItem('hms-session'));
  await page.goto('/');
  await page.locator('#identifier').fill(env.TEST_LOGIN_DRIVER);
  await page.locator('#password').fill(temporary);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
  await changePassword(page, temporary, original);
  await expect(page.getByText('Password updated')).toBeVisible({ timeout: 30_000 });
  expect(problems).toEqual([]);
});
