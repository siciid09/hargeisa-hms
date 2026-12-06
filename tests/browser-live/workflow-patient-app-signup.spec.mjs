// Patient app sign-up with the reception code (owner decision 2026-12-06). Public sign-up stays off; the
// server creates the login only with a valid, unused code and links it to the record in the same step.
// TEST- data only: a new TEST- patient and a new TEST- login (example.com address, no email is sent).
import { randomBytes } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, tag } from './roles-lib.mjs';

const BASE_API = `${process.env.HMS_BASE_URL ?? 'http://localhost:3000'}/api/v1`;
const post = async (path, body, token) => {
  const res = await fetch(BASE_API + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const get = async (path, token) => {
  const res = await fetch(BASE_API + path, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

test('a new patient signs up in the app with the reception code; without a code, or with a used one, nothing is created', async () => {
  test.skip(!hasCredentials('RECEPTION'), 'TEST- logins not configured');
  test.setTimeout(180_000);
  const reception = await apiAs('RECEPTION');
  const t = tag();
  const name = `TEST-SIGNUP${t}`;
  const patient = await reception('POST', '/patients', { first_name: name, last_name: 'Patient', sex_at_birth: 'male', date_of_birth: '1992-02-02' });
  const email = `test-signup-${t.toLowerCase()}@example.com`;
  const secret = `TEST-${randomBytes(9).toString('base64url')}`; // never printed

  // Public sign-up without a code stays off.
  const open = await post('/auth/register', { fullName: name, phone: '+252634000000', email, password: secret });
  expect(open.status).toBe(403);
  expect(open.body.error.code).toBe('SIGNUP_DISABLED');

  // A wrong code creates nothing.
  const wrong = await post('/auth/register-with-code', { code: 'ZZZZ-ZZZZ', email, password: secret });
  expect(wrong.status).toBe(400);
  expect(wrong.body.error.message).toMatch(/not right, or it was already used/);

  // Reception gives the code; the patient signs up with it (typed loosely) and is signed in at once.
  const { code } = await reception('POST', `/patients/${patient.id}/app-link/code`);
  const made = await post('/auth/register-with-code', { code: code.toLowerCase().replace('-', ' '), email, password: secret, locale: 'so' });
  expect(made.status).toBe(201);
  const token = made.body.data.accessToken;
  expect(token).toBeTruthy();
  const health = await get('/patients/me/health', token);
  expect(health.status).toBe(200);
  expect(health.body.data.patientId).toBe(patient.id);
  expect(`${health.body.data.patient.firstName ?? health.body.data.patient.first_name}`).toBe(name);

  // The code works once; the reception card shows the link.
  const again = await post('/auth/register-with-code', { code, email: `x${email}`, password: secret });
  expect(again.status).toBe(400);
  const card = await reception('GET', `/patients/${patient.id}/app-link`);
  expect(card.linked ?? Boolean(card.link)).toBeTruthy();
  // The same email cannot sign up twice; it can sign in.
  const { code: code2 } = await reception('POST', `/patients/${(await reception('POST', '/patients', { first_name: `${name}B`, last_name: 'Patient', sex_at_birth: 'male', date_of_birth: '1992-02-02' })).id}/app-link/code`);
  const twice = await post('/auth/register-with-code', { code: code2, email, password: secret });
  expect(twice.status).toBe(409);
  const signIn = await post('/auth/login', { identifier: email, password: secret });
  expect(signIn.status).toBe(200);
});
