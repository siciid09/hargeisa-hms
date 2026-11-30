// Shared helpers for the live role walkthrough. Credentials come from .env.local and are never
// printed or attached to reports.
import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { freshTotp } from './totp.mjs';

const env = Object.fromEntries(readFileSync(new URL('../../.env.local', import.meta.url), 'utf8').split(/\r?\n/)
  .map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, '')]));

export const ROLES = ['DOCTOR', 'NURSE', 'MIDWIFE', 'LAB', 'RADIOLOGY', 'PHARMACY', 'RECEPTION', 'BILLING', 'DEPTHEAD', 'QUALITY', 'SURGEON', 'ANAESTHETIST', 'THEATRENURSE', 'OBSTETRICIAN'];
// ADMIN is the TEST-Admin login (2026-11-29): administrators must use the authenticator, so its key
// is in .env.local (TEST_LOGIN_ADMIN_TOTP_SECRET) and the helpers type the 6-digit code.
export const hasCredentials = (role) => Boolean(env[`TEST_LOGIN_${role}`]);
const creds = (role) => [env[`TEST_LOGIN_${role}`], env[`TEST_LOGIN_${role}_PASSWORD`]];
export const totpSecret = (role) => env[`TEST_LOGIN_${role}_TOTP_SECRET`];

/** Records browser problems: uncaught errors and API 5xx responses. */
export function watch(page) {
  track(page);
  const problems = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message.slice(0, 200)}`));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 500) problems.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  return problems;
}

export async function login(page, role, retry = true) {
  const [identifier, password] = creds(role);
  await page.goto('/');
  // Switching logins on the same page: drop the previous session, or the sign-in page jumps to its dashboard.
  if (await page.evaluate(() => Boolean(sessionStorage.getItem('hms-session')))) {
    await page.evaluate(() => sessionStorage.removeItem('hms-session'));
    await page.goto('/');
  }
  await page.locator('#identifier').fill(identifier);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  // Sign-in calls Supabase Auth over the internet; after a dropped call ("Unable to sign in") try once more.
  const signedIn = await page.waitForURL(/\/(dashboard|change-password|mfa)/, { timeout: 45_000 }).then(() => true, () => false);
  if (!signedIn) {
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/\/(dashboard|change-password|mfa)/, { timeout: 60_000 });
  }
  if (/\/mfa/.test(page.url())) {
    const secret = totpSecret(role);
    if (!secret) throw new Error(`${role} needs its authenticator key in .env.local`);
    await page.getByLabel('6-digit code').fill(await freshTotp(secret));
    await page.getByRole('button', { name: 'Continue' }).click();
    // Confirming a code elsewhere for the same account (another test signing in through the API)
    // ends this password-only session in Supabase ("session ... does not exist"): sign in again once.
    const confirmed = await page.waitForURL(/\/dashboard/, { timeout: 30_000 }).then(() => true, () => false);
    if (!confirmed) {
      if (!retry) throw new Error(`${role}: the authenticator code was not accepted`);
      return login(page, role, false);
    }
  }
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

const BASE_API = `${process.env.HMS_BASE_URL ?? 'http://localhost:3000'}/api/v1`;
const tokenCache = {};
/** Node-side API client for test set-up as a TEST- role (same rules as the UI). */
export async function apiAs(role) {
  if (!tokenCache[role]) {
    const [identifier, password] = creds(role);
    // Sign-in calls Supabase Auth over the internet; a dropped call ("fetch failed") is retried.
    let r = {};
    for (let attempt = 0; attempt < 3 && !r.success; attempt++) {
      if (attempt) await new Promise((done) => setTimeout(done, 3000));
      r = await fetch(`${BASE_API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password }) }).then((x) => x.json()).catch(() => ({}));
    }
    if (!r.success) throw new Error(`${role} API login failed`);
    tokenCache[role] = r.data.accessToken;
    if (r.data.mfaStep === 'verify') {
      const code = await freshTotp(totpSecret(role));
      const v = await fetch(`${BASE_API}/auth/mfa/confirm`, { method: 'POST', headers: { Authorization: `Bearer ${r.data.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) }).then((x) => x.json());
      if (!v.success) throw new Error(`${role} authenticator code refused: ${v.error?.message ?? ''}`);
      tokenCache[role] = v.data.session.accessToken;
    }
  }
  return async (method, path, body) => {
    const headers = { Authorization: `Bearer ${tokenCache[role]}`, 'Idempotency-Key': crypto.randomUUID() };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    // The phone is required at registration; set-up patients without one state the reason.
    if (method === 'POST' && path === '/patients' && body && !(body.contacts ?? []).some((c) => c.contact_type === 'phone') && body.no_phone_reason === undefined) body = { ...body, no_phone_reason: 'Automatic test' };
    const res = await fetch(BASE_API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${role} ${method} ${path} -> ${res.status} ${j.error?.message ?? ''}`);
    return j.data;
  };
}

/** The raw access token for a role (signed in through the API, authenticator code included). */
export async function rawToken(role) {
  await apiAs(role);
  return tokenCache[role];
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

/** Every visible text inside `selector` whose contrast with what is behind it is below WCAG AA (4.5, large text 3). */
export async function contrastProblems(page, selector = '.ds-band') {
  return page.evaluate((selector) => {
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
    const over = (top, under) => { const a = top[3]; return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1); };
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    // Background behind an element: layer every (semi-)transparent fill down to the first opaque one.
    const bgOf = (el) => { const layers = []; for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] >= 0.99) break; }
      let out = [255, 255, 255, 1]; for (const l of layers.reverse()) out = over(l, out); return out; };
    const out = [];
    for (const band of document.querySelectorAll(selector)) {
      const walker = document.createTreeWalker(band, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent.trim(); if (!text) continue;
        const el = node.parentElement; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
        if (r.width <= 2 || r.height <= 2 || cs.visibility === 'hidden' || Number(cs.opacity) === 0 || el.closest('option, [aria-hidden="true"], .sr-only')) continue;
        let opacity = 1; for (let e = el; e && e !== band.parentElement; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
        if (el.closest(':disabled')) continue; // disabled controls are exempt (WCAG 1.4.3)
        const bg = bgOf(el); const fg = over([...rgba(cs.color).slice(0, 3), rgba(cs.color)[3] * opacity], bg);
        const [L1, L2] = [lum(bg), lum(fg)]; const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
        const size = parseFloat(cs.fontSize); const large = size >= 24 || (size >= 18.6 && Number(cs.fontWeight) >= 700);
        if (ratio < (large ? 3 : 4.5)) out.push(`"${text.slice(0, 50)}" ${ratio.toFixed(2)}:1 (${cs.color} on rgb(${bg.slice(0, 3).map(Math.round).join(',')}))`);
      }
    }
    return out;
  }, selector);
}
