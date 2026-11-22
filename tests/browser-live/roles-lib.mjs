// Shared helpers for the live role walkthrough. Credentials come from .env.local and are never
// printed or attached to reports.
import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';

const env = Object.fromEntries(readFileSync(new URL('../../.env.local', import.meta.url), 'utf8').split(/\r?\n/)
  .map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, '')]));

export const ROLES = ['DOCTOR', 'NURSE', 'MIDWIFE', 'LAB', 'RADIOLOGY', 'PHARMACY', 'RECEPTION', 'BILLING', 'DEPTHEAD', 'QUALITY', 'SURGEON', 'ANAESTHETIST', 'THEATRENURSE', 'OBSTETRICIAN'];
export const hasCredentials = (role) => Boolean(role === 'ADMIN' ? env.SMOKE_TEST_EMAIL : env[`TEST_LOGIN_${role}`]);
const creds = (role) => role === 'ADMIN' ? [env.SMOKE_TEST_EMAIL, env.SMOKE_TEST_PASSWORD] : [env[`TEST_LOGIN_${role}`], env[`TEST_LOGIN_${role}_PASSWORD`]];

/** Records browser problems: uncaught errors and API 5xx responses. */
export function watch(page) {
  track(page);
  const problems = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message.slice(0, 200)}`));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 500) problems.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  return problems;
}

export async function login(page, role) {
  const [identifier, password] = creds(role);
  await page.goto('/');
  await page.locator('#identifier').fill(identifier);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/(dashboard|change-password)/, { timeout: 60_000 });
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible({ timeout: 60_000 });
}

/** Visible error states a user would see on a page. */
export async function visibleErrors(page) {
  const texts = [];
  if (await page.getByText(/Application error|Unhandled Runtime Error|This page could not be found/i).count()) texts.push('Next.js error screen');
  for (const alert of await page.locator('[role="alert"]').all()) {
    if (!(await alert.isVisible())) continue;
    const t = (await alert.innerText()).trim().replace(/\s+/g, ' ');
    if (t && /could not|unexpected|failed|error|invalid|not found|must be a valid/i.test(t)) texts.push(t.slice(0, 160));
  }
  return texts;
}

const inflight = new WeakMap();
function track(page) {
  if (inflight.has(page)) return inflight.get(page);
  const state = { count: 0, last: Date.now() };
  const isApi = (r) => r.url().includes('/api/');
  page.on('request', (r) => { if (isApi(r)) { state.count++; state.last = Date.now(); } });
  const done = (r) => { if (isApi(r)) { state.count = Math.max(0, state.count - 1); state.last = Date.now(); } };
  page.on('requestfinished', done); page.on('requestfailed', done);
  inflight.set(page, state);
  return state;
}

/** Wait until no API request has been in flight for 800 ms (pages that poll never reach network idle). */
export async function settle(page, maxMs = 6_000) {
  const state = track(page);
  await page.waitForLoadState('domcontentloaded');
  const start = Date.now();
  await page.waitForTimeout(300);
  while (Date.now() - start < maxMs) {
    if (state.count === 0 && Date.now() - state.last > 800) return;
    await page.waitForTimeout(200);
  }
}

const BASE_API = 'http://localhost:3000/api/v1';
const tokenCache = {};
/** Node-side API client for test set-up as a TEST- role (same rules as the UI). */
export async function apiAs(role) {
  if (!tokenCache[role]) {
    const [identifier, password] = creds(role);
    const r = await fetch(`${BASE_API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password }) }).then((x) => x.json());
    if (!r.success) throw new Error(`${role} API login failed`);
    tokenCache[role] = r.data.accessToken;
  }
  return async (method, path, body) => {
    const headers = { Authorization: `Bearer ${tokenCache[role]}`, 'Idempotency-Key': crypto.randomUUID() };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(BASE_API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${role} ${method} ${path} -> ${res.status} ${j.error?.message ?? ''}`);
    return j.data;
  };
}

export const FACILITY = '8a5bda3b-2e98-48e0-aa90-e1892409fbd1';
export const TEST_DEPARTMENT = '4041d609-6d05-4f7a-9a1f-def0bab871e4';
export const tag = () => Date.now().toString(36).toUpperCase();

/** A fresh TEST- patient with an open visit, created the way reception would. */
export async function testPatientWithVisit(prefix, sex = 'unknown', encounterType = 'outpatient') {
  const reception = await apiAs('RECEPTION');
  const name = `${prefix}-${tag()}`;
  const patient = await reception('POST', '/patients', { first_name: name, last_name: 'Patient', sex_at_birth: sex, date_of_birth_estimated: true });
  const encounter = await reception('POST', '/encounters', { facilityId: FACILITY, patientId: patient.id, encounterType, departmentId: TEST_DEPARTMENT, status: 'in_progress', startedAt: new Date().toISOString() });
  return { patient, encounter, name };
}

export async function staffIdByFirstName(firstName) {
  const admin = await apiAs('ADMIN');
  const list = await admin('GET', `/staff?q=${encodeURIComponent(firstName)}&page=1&limit=5`);
  return (list ?? []).find((s) => (s.firstName ?? s.first_name) === firstName)?.id;
}

/** Pay first (billing decision 1): lets a workflow test serve an unpaid TEST- patient, the way an
 *  administrator would ("Allow without payment", reason recorded). entityType: 'queue_entry' or
 *  'medication_request'. For a queue, pass { queueId, patientId } to allow that patient's entries. */
export async function allowUnpaid(entityType, target, reason = 'TEST- workflow test: payment not part of this test') {
  const admin = await apiAs('ADMIN');
  if (entityType === 'queue_entry' && typeof target === 'object') {
    const board = await admin('GET', `/queues/${target.queueId}/board`);
    const ids = board.entries.filter((e) => e.patientId === target.patientId && ['waiting', 'called', 'in_service'].includes(e.status)).map((e) => e.id);
    for (const id of ids) await admin('POST', '/billing/clearances', { entityType, entityId: id, reason });
    return ids;
  }
  return admin('POST', '/billing/clearances', { entityType, entityId: target, reason });
}
