// Go-live security (2026-11-29): session tokens in httpOnly cookies; 6-digit authenticator, required
// for administrators and optional for others; one-time backup codes; administrator reset.
// TEST- logins only. The driver's authenticator is switched off again at the end.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, totpSecret } from './roles-lib.mjs';
import { freshTotp, totp } from './totp.mjs';

const BASE = `${process.env.HMS_BASE_URL ?? 'http://localhost:3000'}/api/v1`;

test('the browser never holds the session tokens: httpOnly cookies, placeholder in storage', async ({ page, browser }) => {
  test.skip(!hasCredentials('NURSE'), 'nurse login not configured');
  test.setTimeout(180_000);
  await login(page, 'NURSE');
  const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem('hms-session') || '{}'));
  expect(stored.accessToken).toBe('cookie');
  expect(stored.refreshToken).toBe('cookie');
  expect(await page.evaluate(() => document.cookie)).not.toMatch(/hms-(at|rt)/);
  const cookies = await page.context().cookies();
  const access = cookies.find((c) => c.name.endsWith('hms-at'));
  const refresh = cookies.find((c) => c.name.endsWith('hms-rt'));
  expect(access, 'access cookie').toBeTruthy();
  expect(access.httpOnly && refresh.httpOnly).toBe(true);
  expect(access.sameSite).toBe('Strict');
  expect(refresh.path).toBe('/api/v1/auth');
  // The app works with the cookie (dashboard loaded); a stranger with only the placeholder gets nothing.
  const other = await browser.newContext();
  const r = await other.request.get('/api/v1/auth/context', { headers: { Authorization: 'Bearer cookie' } });
  expect(r.status()).toBe(401);
  await other.close();
  // Refresh through the cookie keeps the session.
  const refreshed = await page.request.post('/api/v1/auth/refresh', { data: { refreshToken: 'cookie' } });
  expect(refreshed.ok()).toBe(true);
  expect((await refreshed.json()).data.accessToken).toBe('cookie');
  // Signing out clears the cookies.
  await page.getByRole('button', { name: /test-nurse|TEST-Nurse|Account menu/i }).first().click().catch(() => undefined);
  await page.request.post('/api/v1/auth/logout', { headers: { Authorization: 'Bearer cookie' } });
  expect((await page.context().cookies()).filter((c) => /hms-(at|rt)$/.test(c.name) && c.value)).toEqual([]);
});

test('administrator: password alone is not enough; the 6-digit code is asked at sign-in', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN') || !totpSecret('ADMIN'), 'TEST-Admin with authenticator not configured');
  test.setTimeout(180_000);
  // API: a password-only session is refused everywhere except the authenticator step.
  const env = await import('node:fs').then((fs) => Object.fromEntries(fs.readFileSync(new URL('../../.env.local', import.meta.url), 'utf8').split(/\r?\n/).map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, '')])));
  const signIn = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: env.TEST_LOGIN_ADMIN, password: env.TEST_LOGIN_ADMIN_PASSWORD }) }).then((x) => x.json());
  expect(signIn.data.mfaStep).toBe('verify');
  const blocked = await fetch(`${BASE}/auth/context`, { headers: { Authorization: `Bearer ${signIn.data.accessToken}` } });
  expect(blocked.status).toBe(403);
  expect((await blocked.json()).error.code).toBe('MfaRequiredError');
  const wrong = await fetch(`${BASE}/auth/mfa/confirm`, { method: 'POST', headers: { Authorization: `Bearer ${signIn.data.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: totp(env.TEST_LOGIN_ADMIN_TOTP_SECRET, Date.now() - 10 * 60_000) }) });
  expect(wrong.status).toBe(400);
  // Browser: after the password the code screen comes; the right code opens the dashboard.
  await page.goto('/');
  await page.locator('#identifier').fill(env.TEST_LOGIN_ADMIN);
  await page.locator('#password').fill(env.TEST_LOGIN_ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/mfa/, { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  await page.getByLabel('6-digit code').fill(await freshTotp(env.TEST_LOGIN_ADMIN_TOTP_SECRET));
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
  // Settings shows it is on and required.
  await page.goto('/settings'); await settle(page);
  await page.getByRole('button', { name: /Security/ }).first().click();
  const section = page.getByRole('region', { name: 'Authenticator app' });
  await expect(section).toContainText('Required for administrators');
  await expect(section).toContainText('On');
  await expect(section.getByRole('button', { name: 'Turn off' })).toHaveCount(0);
});

test('optional authenticator: set up with backup codes, sign in with a code, lost phone with a backup code, administrator reset', async ({ page }) => {
  test.skip(!hasCredentials('DRIVER') || !hasCredentials('ADMIN'), 'logins not configured');
  test.setTimeout(300_000);
  // Start clean: a previous run may have left the driver's authenticator on.
  const adminApi = await apiAs('ADMIN');
  const driverStaff = (await adminApi('GET', '/staff?q=TEST-Driver&page=1&limit=10')).find((s) => (s.employeeNumber ?? s.employee_number) === 'TEST-DRIVER-001');
  const driverUserId = (await adminApi('GET', `/staff/${driverStaff.id}`)).userId;
  if ((await adminApi('GET', `/users/${driverUserId}/account/profile`)).mfaEnabled) await adminApi('POST', `/users/${driverUserId}/account/mfa-reset`, { reason: 'TEST- clean start' });
  await login(page, 'DRIVER');
  await page.goto('/settings'); await settle(page);
  await page.getByRole('button', { name: /Security/ }).first().click();
  const section = page.getByRole('region', { name: 'Authenticator app' });
  await expect(section).toContainText('Off');
  await section.getByRole('link', { name: 'Set up authenticator' }).click();
  await page.waitForURL(/\/mfa\?setup=1/);
  await page.getByRole('button', { name: 'Start set-up' }).click();
  // The picture must really be drawn (hand test 2026-11-30: the QR code was empty for everybody).
  await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible();
  await expect.poll(() => page.getByRole('img', { name: /QR code/ }).evaluate((img) => img.naturalWidth)).toBeGreaterThan(50);
  await page.getByText(/Can.t scan\? Type this key instead/).click();
  const secret = (await page.getByLabel('Set-up key').innerText()).replace(/\s/g, '');
  await page.getByLabel('6-digit code').fill(await freshTotp(secret));
  await page.getByRole('button', { name: 'Confirm code' }).click();
  await expect(page.getByRole('heading', { name: 'Save your backup codes' })).toBeVisible({ timeout: 30_000 });
  const codes = (await page.getByRole('list', { name: 'Backup codes' }).innerText()).split(/\s+/).filter(Boolean);
  expect(codes).toHaveLength(10);
  // Note 45: pressing Continue without the tick explains, instead of a grey button; nothing is lost.
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Print or save the codes first' })).toBeVisible();
  expect(page.url()).toMatch(/\/mfa/);
  await page.getByLabel('I printed or saved my backup codes').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL(/\/settings/);

  // Next sign-in asks for the code. Lost phone: a backup code removes the old authenticator.
  await page.evaluate(() => sessionStorage.removeItem('hms-session'));
  await page.goto('/');
  const env = await import('node:fs').then((fs) => Object.fromEntries(fs.readFileSync(new URL('../../.env.local', import.meta.url), 'utf8').split(/\r?\n/).map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, '')])));
  await page.locator('#identifier').fill(env.TEST_LOGIN_DRIVER);
  await page.locator('#password').fill(env.TEST_LOGIN_DRIVER_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/mfa/, { timeout: 60_000 });
  await page.getByRole('button', { name: 'Use a backup code' }).click();
  await page.getByRole('textbox', { name: 'Backup code' }).fill('zzzzz-zzzzz');
  await page.getByRole('button', { name: 'Use backup code' }).click();
  await expect(page.getByText('That backup code is not right, or it was already used.')).toBeVisible();
  await page.getByRole('textbox', { name: 'Backup code' }).fill(codes[0]);
  await page.getByRole('button', { name: 'Use backup code' }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });

  // Switch it on again through the API, then an administrator resets it (lost phone, no codes).
  const driverSignIn = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: env.TEST_LOGIN_DRIVER, password: env.TEST_LOGIN_DRIVER_PASSWORD }) }).then((x) => x.json());
  expect(driverSignIn.data.mfaStep).toBeNull();
  const call = (path, body) => fetch(`${BASE}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${driverSignIn.data.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((x) => x.json());
  const setup = (await call('/auth/mfa/setup', {})).data;
  expect((await call('/auth/mfa/confirm', { factorId: setup.factorId, code: totp(setup.secret) })).data.backupCodes).toHaveLength(10);
  const admin = await apiAs('ADMIN');
  const staff = (await admin('GET', '/staff?q=TEST-Driver&page=1&limit=10')).find((s) => (s.employeeNumber ?? s.employee_number) === 'TEST-DRIVER-001');
  const userId = (await admin('GET', `/staff/${staff.id}`)).userId;
  expect((await admin('GET', `/users/${userId}/account/profile`)).mfaEnabled).toBe(true);
  await expect(admin('POST', `/users/${userId}/account/mfa-reset`, {})).rejects.toThrow(/-> 422|-> 400/);
  await admin('POST', `/users/${userId}/account/mfa-reset`, { reason: 'TEST- phone lost' });
  expect((await admin('GET', `/users/${userId}/account/profile`)).mfaEnabled).toBe(false);
  const history = await admin('GET', `/users/${userId}/account/history`);
  expect(history.map((h) => h.label)).toEqual(expect.arrayContaining(['Authenticator reset by an administrator', 'Backup code used (authenticator removed)', 'Authenticator switched on']));
});
