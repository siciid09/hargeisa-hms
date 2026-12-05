// 2026-11-24: admin switch for public sign-up. Owner decision 2026-12-05: the switch is OFF until the
// patient app is safe. This test checks it both ways and always puts back the setting it found.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle } from './roles-lib.mjs';

const BASE = process.env.HMS_BASE_URL ?? 'http://localhost:3000';

test('Settings > Security: public sign-up switch refuses sign-up when off (left as found)', async ({ page }) => {
  test.skip(!['ADMIN', 'NURSE'].every(hasCredentials), 'TEST- logins not configured');
  const admin = await apiAs('ADMIN');
  const found = (await admin('GET', '/settings/public-signup')).enabled;
  // A nurse may not change it.
  await expect((await apiAs('NURSE'))('PUT', '/settings/public-signup', { enabled: false })).rejects.toThrow(/-> 403/);
  try {
    await login(page, 'ADMIN');
    await page.goto('/settings?section=security'); await settle(page);
    await page.getByRole('button', { name: 'Security' }).first().click().catch(() => {});
    await admin('PUT', '/settings/public-signup', { enabled: true }); await page.reload(); await settle(page);
    await page.getByRole('button', { name: 'Security' }).first().click().catch(() => {});
    const card = page.getByRole('region', { name: 'Public sign-up' });
    await expect(card).toContainText('On');
    await card.getByRole('button', { name: 'Turn public sign-up off' }).click();
    await expect(card.getByRole('status')).toContainText('Public sign-up is off');
    const r = await fetch(`${BASE}/api/v1/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fullName: 'TEST- Signup Blocked', phone: '+252630000000', password: 'TEST-not-used-1' }) });
    const body = await r.json();
    expect(r.status).toBe(403);
    expect(body.error.code).toBe('SIGNUP_DISABLED');
    await card.getByRole('button', { name: 'Turn public sign-up on' }).click();
    await expect(card.getByRole('status')).toContainText('Public sign-up is on');
  } finally {
    await admin('PUT', '/settings/public-signup', { enabled: found });
  }
  expect((await admin('GET', '/settings/public-signup')).enabled).toBe(found);
});
