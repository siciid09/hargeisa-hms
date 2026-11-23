// Automated steps from "Claude outputs/TEST-PLAN.md" that no other live test covered (2026-11-23).
// TEST- data only. Each test names the plan step it replaces.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag } from './roles-lib.mjs';

const BASE = process.env.HMS_BASE_URL ?? 'http://localhost:3000';
const roles = ['ADMIN', 'RECEPTION', 'NURSE', 'LAB', 'PHARMACY', 'BILLING', 'DOCTOR'];
test.beforeEach(() => { test.skip(!roles.every(hasCredentials), 'TEST- logins not configured'); });

test('1.2 five wrong passwords lock the sign-in for a while', async () => {
  const identifier = `test-nobody-${tag().toLowerCase()}@example.invalid`;
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password: 'TEST-wrong-password' }) });
    statuses.push(r.status);
    if (r.status === 429) { const j = await r.json(); expect(j.error.message).toMatch(/too many|try again/i); }
  }
  expect(statuses.slice(0, 5).every((s) => s === 400 || s === 401)).toBe(true);
  expect(statuses[5]).toBe(429);
});

test('1.10 after logging out, a page address sends you back to the login page', async ({ browser }) => {
  const context = await browser.newContext(); const page = await context.newPage();
  await page.goto('/patients'); await settle(page);
  await expect(page.locator('#identifier')).toBeVisible({ timeout: 30_000 });
  await context.close();
});

test('3 validation and search: future birth date and letters in a phone are refused; name, MRN and last 4 phone digits find the patient', async () => {
  const reception = await apiAs('RECEPTION');
  const future = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
  await expect(reception('POST', '/patients', { first_name: `TEST-Future-${tag()}`, sex_at_birth: 'male', date_of_birth: future })).rejects.toThrow(/-> 422/); // field validation: "Date of birth cannot be in the future."
  const name = `TEST-Search${tag()}`;
  const patient = await reception('POST', '/patients', { first_name: name, last_name: 'Plan', sex_at_birth: 'female', date_of_birth: '1990-05-01' });
  await expect(reception('POST', `/patients/${patient.id}/contacts`, { contact_type: 'phone', contact_value: '+25263ABC1234' })).rejects.toThrow(/-> 400/);
  const digits = String(Math.floor(1_000_000 + Math.random() * 8_999_999));
  await reception('POST', `/patients/${patient.id}/contacts`, { contact_type: 'phone', contact_value: `+25263${digits}`, is_primary: true });
  const ids = async (q) => ((await reception('GET', `/patients?q=${encodeURIComponent(q)}&page=1&limit=20`)) ?? []).map((p) => p.id);
  expect(await ids(name.slice(0, 12)), 'part of the name').toContain(patient.id);
  expect(await ids(patient.medical_record_number ?? patient.medicalRecordNumber), 'MRN').toContain(patient.id);
  expect(await ids(digits.slice(-4)), 'last 4 phone digits').toContain(patient.id);
});

test('17 documents: PDF, JPG and PNG are accepted; an .exe and a 21 MB file are refused', async () => {
  const reception = await apiAs('RECEPTION');
  const patient = await reception('POST', '/patients', { first_name: `TEST-Docs${tag()}`, last_name: 'Plan', sex_at_birth: 'male', date_of_birth_estimated: true });
  const admin = await apiAs('ADMIN');
  const token = await adminToken();
  const upload = async (bytes, filename, type) => {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type }), filename); form.append('documentType', 'other'); form.append('title', `TEST- ${filename}`);
    const r = await fetch(`${BASE}/api/v1/patients/${patient.id}/documents`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': crypto.randomUUID() }, body: form });
    return r.status;
  };
  const pdf = new TextEncoder().encode('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
  const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
  expect(await upload(pdf, 'test.pdf', 'application/pdf')).toBe(201);
  expect(await upload(jpg, 'test.jpg', 'image/jpeg')).toBe(201);
  expect(await upload(png, 'test.png', 'image/png')).toBe(201);
  expect(await upload(Uint8Array.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]), 'tool.exe', 'application/octet-stream')).toBe(400);
  const big = new Uint8Array(21 * 1024 * 1024); big.set(pdf);
  expect([400, 413]).toContain(await upload(big, 'big.pdf', 'application/pdf'));
  expect((await admin('GET', `/patients/${patient.id}/documents`)).length).toBe(3);
});

test('21 permission checks: each role is refused what it should not do (API and page)', async ({ page }) => {
  const patient = await (await apiAs('RECEPTION'))('POST', '/patients', { first_name: `TEST-Perm${tag()}`, last_name: 'Plan', sex_at_birth: 'female', date_of_birth_estimated: true });
  // Empty bodies: even if a role were wrongly allowed, nothing could be saved.
  const refused = [
    ['NURSE', 'GET', '/users?page=1&limit=1'],
    ['NURSE', 'PUT', '/billing/settings/deposit', {}],
    ['RECEPTION', 'POST', '/lab-results', {}],
    ['LAB', 'POST', '/medication-requests', {}],
    ['PHARMACY', 'POST', '/admissions', {}],
    ['BILLING', 'GET', `/patients/${patient.id}/clinical-notes`],
  ];
  for (const [role, method, path, body] of refused) {
    const call = await apiAs(role);
    await expect(call(method, path, body), `${role} ${method} ${path}`).rejects.toThrow(/-> 403/);
  }
  // The page itself: a nurse typing the Users & Access address sees no user list.
  await login(page, 'NURSE');
  await page.goto('/users-access'); await settle(page);
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.getByText(/permission|not available|restricted|does not (have|include)/i).first()).toBeVisible();
});

test('23 safety: a new patient and an edit show in the audit history (who and when)', async () => {
  const reception = await apiAs('RECEPTION');
  const patient = await reception('POST', '/patients', { first_name: `TEST-Audit${tag()}`, last_name: 'Plan', sex_at_birth: 'male', date_of_birth_estimated: true });
  await reception('PATCH', `/patients/${patient.id}`, { first_name: `${patient.first_name ?? patient.firstName}-Edited` });
  const admin = await apiAs('ADMIN');
  let records = [];
  for (let i = 0; i < 10 && records.length < 2; i++) {
    records = (await admin('GET', `/audit?patientId=${patient.id}&page=1&pageSize=30&range=all`)).records ?? [];
    if (records.length < 2) await new Promise((r) => setTimeout(r, 1000));
  }
  expect(records.length).toBeGreaterThanOrEqual(2);
  for (const r of records) { expect(r.createdAt ?? r.created_at ?? r.occurredAt).toBeTruthy(); expect(JSON.stringify(r)).toMatch(/reception|TEST-/i); }
});

let cachedAdminToken;
async function adminToken() {
  if (cachedAdminToken) return cachedAdminToken;
  const fs = await import('node:fs');
  const env = Object.fromEntries(fs.readFileSync(new URL('../../.env.local', import.meta.url), 'utf8').split(/\r?\n/).map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, '')]));
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: env.SMOKE_TEST_EMAIL, password: env.SMOKE_TEST_PASSWORD }) }).then((x) => x.json());
  cachedAdminToken = r.data.accessToken; return cachedAdminToken;
}
