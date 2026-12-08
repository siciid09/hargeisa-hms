// FIX-LIST items 1-5 (owner 2026-12-07). TEST- data only, Test Main Facility only.
// The TEST patient-app login is NOT used (the owner's hand test uses it): a throwaway TEST- app login is made
// with a reception code, like a new patient would. Background jobs are switched off on the test server, and
// the reminder / escalation / automatic cancel rules are covered by tests/app-requests.test.mjs.
import { test, expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, watch } from './roles-lib.mjs';

const BASE_API = `${process.env.HMS_BASE_URL ?? 'http://localhost:3000'}/api/v1`;
const call = async (method, path, token, body) => {
  const res = await fetch(BASE_API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${json?.error?.message ?? ''}`);
  return json.data;
};

test('1: a request from the app is in "Waiting app requests"; reception is told; the box opens it', async ({ page }) => {
  test.skip(!['RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(300_000);
  const reception = await apiAs('RECEPTION');
  const t = tag();
  const name = `TEST-WAIT${t}`;
  const patient = await reception('POST', '/patients', { first_name: name, last_name: 'Patient', sex_at_birth: 'female', date_of_birth: '1991-01-01' });
  const { code } = await reception('POST', `/patients/${patient.id}/app-link/code`, {});
  const secret = `T${randomBytes(9).toString('hex')}a1!`; // never printed
  const made = await call('POST', '/auth/register-with-code', null, { code, email: `test-wait-${t.toLowerCase()}@example.com`, password: secret });
  const token = made.accessToken;
  const from = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date(Date.now() + 3 * 86400000));
  let asked = null;
  for (const c of (await call('GET', '/patients/me/booking-options', token)).filter((x) => /TEST/i.test(`${x.name} ${x.facility}`))) {
    const slot = (await call('GET', `/patients/me/free-slots?departmentId=${c.id}&from=${from}&days=7`, token)).days.flatMap((d) => d.slots)[0];
    if (slot) { asked = await call('POST', '/patients/me/appointment-requests', token, { departmentId: c.id, providerStaffId: slot.providerStaffId, start: slot.start, reason: 'TEST- fix list 1' }); break; }
  }
  test.skip(!asked, 'no TEST clinic with a free time');
  try {
    const waiting = await reception('GET', '/appointments/app-requests');
    const mine = waiting.find((w) => w.id === asked.id);
    expect(mine).toMatchObject({ patientName: expect.stringContaining(name), remindedAt: null, escalatedAt: null });
    const notes = await reception('GET', '/notifications?limit=50');
    expect(JSON.stringify(notes)).toContain('New appointment request from the patient app');

    const problems = watch(page);
    await login(page, 'RECEPTION');
    await page.goto('/appointments'); await settle(page);
    const box = page.getByRole('region', { name: /Waiting app requests/ });
    await expect(box).toBeVisible({ timeout: 30_000 });
    await expect(box.getByRole('heading')).toContainText(/Waiting app requests \(\d+\)/);
    const row = box.getByRole('button', { name: new RegExp(name) });
    await expect(row).toContainText(/Waiting \d+ (min|h)/);
    await row.click();
    await expect(page.getByRole('button', { name: 'Accept request' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Decline request' }).click();
    const d = page.getByRole('dialog').last();
    await d.getByLabel(/Reason for declining/).fill('TEST- fix list test finished');
    await d.getByRole('button', { name: 'Decline request' }).click();
    await expect.poll(async () => (await reception('GET', '/appointments/app-requests')).some((w) => w.id === asked.id), { timeout: 30_000 }).toBe(false);
    expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
  } finally {
    await reception('POST', `/patients/${patient.id}/app-link/unlink`, { reason: 'TEST- test finished' }).catch(() => undefined);
  }
});

test('2: administrators add, rename, switch off and on a gas type', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const t = tag();
  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/medical-gas'); await settle(page);
  await page.locator('select').filter({ has: page.locator(`option[value="${FACILITY}"]`) }).first().selectOption(FACILITY); await settle(page);
  await page.getByRole('region', { name: 'Setup steps' }).getByRole('button', { name: /Gases & services/ }).click();
  const panel = page.getByRole('region', { name: 'Gas types (whole hospital)' });
  const add = panel.getByRole('form', { name: 'Add gas type' });
  await add.getByLabel('Name').fill('x'); await add.getByRole('button', { name: 'Add gas type' }).click();
  await expect(panel.getByRole('alert')).toContainText('Write the gas name');
  await add.getByLabel('Name').fill(`TEST-Nitrous ${t}`); await add.getByLabel('Code').fill(`TEST-N2O-${t}`); await add.getByLabel('Unit').fill('kg');
  await add.getByRole('button', { name: 'Add gas type' }).click();
  const item = panel.getByRole('listitem').filter({ hasText: `TEST-N2O-${t}` });
  await expect(item).toContainText(`TEST-Nitrous ${t}`, { timeout: 30_000 });
  await item.getByRole('button', { name: 'Edit' }).click();
  await panel.getByRole('form', { name: `Edit TEST-Nitrous ${t}` }).getByLabel('Name').fill(`TEST-Nitrous oxide ${t}`);
  await panel.getByRole('form', { name: `Edit TEST-Nitrous ${t}` }).getByRole('button', { name: 'Save' }).click();
  await expect(item).toContainText(`TEST-Nitrous oxide ${t}`, { timeout: 30_000 });
  await item.getByRole('button', { name: 'Switch off' }).click();
  await panel.getByRole('button', { name: /^Show switched off/ }).click(); // switched-off gases are hidden by default
  await expect(item).toContainText('Switched off', { timeout: 30_000 });
  await expect(page.getByRole('form', { name: 'Add a service' }).getByRole('combobox', { name: 'Gas', exact: true }).locator('option', { hasText: `TEST-Nitrous oxide ${t}` })).toHaveCount(0);
  await item.getByRole('button', { name: 'Switch on' }).click();
  await expect(item).not.toContainText('Switched off', { timeout: 30_000 });
  await item.getByRole('button', { name: 'Switch off' }).click(); // leave the TEST- gas switched off
  await expect(item).toContainText('Switched off', { timeout: 30_000 });
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});

test('3-5: blood rules in words, Approve needs a reason; screening as choice lists; Status next to the number', async ({ page }) => {
  test.skip(!['LABVERIFIER', 'LAB'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(300_000);
  const problems = watch(page);
  const open = async () => {
    await page.goto('/blood-bank'); await settle(page);
    const f = page.locator('select').filter({ has: page.locator(`option[value="${FACILITY}"]`) }).first();
    await f.selectOption(FACILITY); await settle(page);
    expect(await f.inputValue()).toBe(FACILITY); // never the real hospital
  };
  const group = (name) => page.getByRole('navigation', { name: 'Blood Bank sections' }).getByRole('button', { name, exact: true }).click();
  await login(page, 'LABVERIFIER');
  await open();
  await group('Records'); await page.getByRole('button', { name: 'Facility policy', exact: true }).click(); await settle(page);
  const rules = page.getByRole('region', { name: 'Donor screening tests' });
  await expect(rules).toContainText('Approved');
  await expect(rules).toContainText('Tests: HIV, HBsAg, HCV, Syphilis');
  await expect(page.getByText('Configuration JSON')).toHaveCount(0);
  // Change the TEST facility's expiry warning, then approve it again (a reason is required).
  const expiry = page.getByRole('region', { name: 'Expiry warning' });
  await expiry.getByRole('button', { name: /Change|Set this rule/ }).click();
  await expiry.getByLabel('Warn this many hours before expiry').fill('72');
  await expiry.getByRole('button', { name: 'Save rule' }).click();
  await expect(expiry).toContainText('Waiting for approval', { timeout: 30_000 });
  await expiry.getByRole('button', { name: 'Approve' }).click();
  await expiry.getByRole('button', { name: 'Approve rule' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Write why the rule is approved' })).toBeVisible();
  await expiry.getByLabel('Reason (kept with the approval)').fill('TEST- rules for hand test');
  await expiry.getByRole('button', { name: 'Approve rule' }).click();
  await expect(expiry).toContainText('Approved', { timeout: 30_000 });
  await expect(expiry).toContainText('Warn 72 hours before expiry.');

  await login(page, 'LAB');
  await open();
  await group('Donations & testing'); await settle(page);
  await page.getByRole('row').filter({ hasText: /DON-2026-/ }).first().getByRole('button', { name: /^Actions/ }).click();
  await page.getByRole('menuitem', { name: 'Record screening' }).click();
  const form = page.getByRole('dialog').last();
  await expect(form.getByText('Shared lab result ID')).toHaveCount(0);
  await expect.poll(async () => form.locator('select').nth(0).locator('option').allInnerTexts(), { timeout: 30_000 }).toEqual(expect.arrayContaining(['HIV', 'HBsAg', 'HCV', 'Syphilis']));
  await expect(form.locator('select').nth(1).locator('option')).toContainText(['Non-reactive']);
  await expect(form.getByLabel('Lab report number')).toBeVisible();
  await form.getByRole('button', { name: 'Cancel' }).click();

  await group('Requests & crossmatch'); await settle(page);
  const headers = (await page.getByRole('columnheader').allInnerTexts()).map((h) => h.trim());
  expect(headers.slice(0, 2)).toEqual(['Request', 'Status']);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
