// Patient app Step 2 (owner decision 2026-12-05): one-time reception code after an ID check.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const sourceUrl = (relative) => pathToFileURL(path.join(root, relative)).href;
const PATIENT = 'b1000000-0000-4000-8000-000000000001';
const ORG = 'b2000000-0000-4000-8000-000000000002';
const state = {};
const reset = (over = {}) => Object.assign(state, { sql: [], attempts: 0, cleared: 0, codeHash: null, linkedUser: false, linkedPatient: false, emailTaken: false, audits: [], ...over });
const handle = async (sql, params = []) => {
  state.sql.push({ sql, params });
  if (/FROM hms\.app_users WHERE auth_user_id = \$1/.test(sql)) return { rows: [{ id: 'app-user' }] };
  if (/FROM hms\.patient_user_links WHERE user_id = \$1 AND active/.test(sql)) return { rowCount: state.linkedUser ? 1 : 0, rows: [] };
  if (/FROM hms\.patient_user_links WHERE patient_id = \$1 AND active/.test(sql)) return { rowCount: state.linkedPatient ? 1 : 0, rows: [] };
  if (/FROM hms\.patient_app_link_codes\s+WHERE code_hash = \$1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now\(\) FOR UPDATE/.test(sql)) return { rows: params[0] === state.codeHash ? [{ id: 'code-1', organization_id: ORG, patient_id: PATIENT, created_by_user_id: 'reception-user' }] : [] };
  if (/FROM hms\.patient_app_link_codes c JOIN hms\.patients p/.test(sql)) return { rows: params[0] === state.codeHash && !state.linkedPatient ? [{ name: 'TEST-Amina Ali Hassan' }] : [] };
  if (/SELECT 1 FROM hms\.app_users WHERE lower\(email\)/.test(sql)) return { rowCount: state.emailTaken ? 1 : 0, rows: [] };
  if (/INSERT INTO hms\.app_users/.test(sql)) { state.appUserParams = params; return { rows: [{ id: 'new-app-user' }] }; }
  if (/SELECT created_by_user_id FROM hms\.patient_app_link_codes/.test(sql)) return { rows: [{ created_by_user_id: 'reception-user' }] };
  if (/INSERT INTO hms\.patient_user_links/.test(sql)) { state.linkParams = params; return { rows: [{ id: 'link-1' }] }; }
  if (/INSERT INTO hms\.patient_app_link_codes/.test(sql)) { state.savedHash = params[2]; return { rows: [{ id: 'code-2', expires_at: new Date('2026-12-06T10:00:00Z') }] }; }
  if (/SELECT id FROM hms\.patients WHERE id = \$1 AND organization_id = \$2/.test(sql)) return { rows: [{ id: PATIENT }] };
  if (/code_hash = \$1 AND used_at IS NULL AND revoked_at IS NULL'?$/.test(sql.trim()) || /SELECT 1 FROM hms\.patient_app_link_codes WHERE code_hash/.test(sql)) return { rowCount: 0, rows: [] };
  return { rows: [], rowCount: 1 };
};
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: handle, transaction: async (fn) => fn({ query: handle }) } });
mock.module(sourceUrl('src/lib/auth.ts'), { namedExports: { getAuthenticatedUserId: async () => 'auth-user' } });
mock.module(sourceUrl('src/lib/authorization.ts'), { namedExports: { requirePermission: async () => ({ userId: 'staff-auth', organizationId: ORG }) } });
mock.module(sourceUrl('src/lib/login-rate-limit.ts'), { namedExports: {
  assertNotLocked: async () => { if (state.attempts >= 5) throw Object.assign(new Error('Too many attempts. Please wait a few minutes and try again.'), { statusCode: 429 }); },
  recordAttempt: async () => { state.attempts += 1; return state.attempts >= 5; },
  clearBucket: async () => { state.cleared += 1; },
  clientIp: () => '203.0.113.9',
  guardRegister: async () => {},
} });
mock.module(sourceUrl('src/modules/auth/auth.service.ts'), { namedExports: { login: async () => ({ accessToken: 'token' }) } });
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), { namedExports: { writeAuditEvent: async (_c, e) => { state.audits.push(e); } } });
const link = await import('../src/modules/patient-portal/patient-app-link.ts');

test('codes: 8 easy-to-read characters, stored only as a hash, typing is forgiving', () => {
  const code = link.newLinkCode();
  assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(link.hashLinkCode(code), link.hashLinkCode(code.toLowerCase().replace('-', ' ')));
  assert.notEqual(link.hashLinkCode(code), code);
});

test('reception gives a code: only the hash is saved, the code is shown once, the action is audited', async () => {
  reset();
  const given = await link.giveAppCode({ userId: 'staff-auth', organizationId: ORG }, PATIENT);
  assert.equal(state.savedHash, link.hashLinkCode(given.code));
  assert.ok(!state.sql.some((s) => s.params.includes(given.code)), 'the plain code is never sent to the database');
  assert.equal(state.audits[0].action, 'patient_app.code_given');
  reset({ linkedPatient: true });
  await assert.rejects(link.giveAppCode({ userId: 'staff-auth', organizationId: ORG }, PATIENT), /already has an app login/);
});

test('the right code links the login to that record and records who gave the code', async () => {
  reset({ codeHash: link.hashLinkCode('ABCD-EFGH') });
  assert.deepEqual(await link.linkWithCode('auth-user', { code: 'abcd efgh' }), { linked: true });
  assert.deepEqual(state.linkParams.slice(0, 5), [ORG, 'app-user', PATIENT, 'reception-user', 'code-1']);
  assert.ok(state.sql.some((s) => /UPDATE hms\.patient_app_link_codes SET used_at = now\(\)/.test(s.sql)));
  assert.equal(state.cleared, 1);
});

test('wrong, used or expired codes give one answer; 5 wrong codes lock; one record, one login', async () => {
  reset({ codeHash: link.hashLinkCode('ABCD-EFGH') });
  for (let i = 0; i < 5; i++) await assert.rejects(link.linkWithCode('auth-user', { code: 'ZZZZ-ZZZZ' }), (e) => e.message === link.WRONG_CODE);
  await assert.rejects(link.linkWithCode('auth-user', { code: 'ABCD-EFGH' }), /Too many attempts/);
  reset({ codeHash: link.hashLinkCode('ABCD-EFGH'), linkedPatient: true });
  await assert.rejects(link.linkWithCode('auth-user', { code: 'ABCD-EFGH' }), (e) => e.message === link.WRONG_CODE); // record already has a login
  reset({ codeHash: link.hashLinkCode('ABCD-EFGH'), linkedUser: true });
  await assert.rejects(link.linkWithCode('auth-user', { code: 'ABCD-EFGH' }), /already linked/);
  reset();
  await assert.rejects(link.linkWithCode('auth-user', { code: 'AB' }), (e) => e.message === link.WRONG_CODE);
  assert.equal(state.attempts, 1);
});

// Sign-up with the reception code (owner decision 2026-12-06): public sign-up stays off.
const signup = await import('../src/modules/patient-portal/patient-app-signup.ts');
const fakeLogins = () => {
  const made = []; const removed = []; const signedIn = [];
  return { made, removed, signedIn, deps: {
    createLogin: async (email, _password, name) => { made.push({ email, name }); return 'c1000000-0000-4000-8000-000000000001'; },
    deleteLogin: async (id) => { removed.push(id); },
    signIn: async (input) => { signedIn.push(input.identifier); return { accessToken: 'token', user: { email: input.identifier } }; },
  } };
};
const req = { headers: new Headers() };
const body = (over = {}) => ({ code: 'ABCD-EFGH', email: 'TEST-amina@example.com', password: 'TEST-long-pass-1', ...over });

test('sign-up with a valid code: login, app account and link in one step, name from the hospital record, signed in', async () => {
  reset({ codeHash: link.hashLinkCode('ABCD-EFGH') });
  const fake = fakeLogins();
  const result = await signup.signUpWithCode(req, body({ code: 'abcd efgh', fullName: 'Someone Else' }), fake.deps);
  assert.equal(result.accessToken, 'token');
  assert.deepEqual(fake.made, [{ email: 'test-amina@example.com', name: 'TEST-Amina Ali Hassan' }]);
  assert.deepEqual(fake.removed, []);
  assert.equal(state.appUserParams[2], 'test-amina@example.com');
  assert.equal(state.linkParams[1], 'new-app-user');
  assert.equal(state.linkParams[2], PATIENT);
  assert.ok(state.sql.some((s) => /UPDATE hms\.patient_app_link_codes SET used_at = now\(\)/.test(s.sql)));
  assert.match(JSON.stringify(state.sql.find((s) => /INSERT INTO hms\.audit_logs/.test(s.sql)).params), /signup/);
  assert.equal(state.cleared, 2);
});

test('sign-up: a wrong, used or expired code creates nothing and counts as a wrong try; 5 lock it', async () => {
  reset({ codeHash: link.hashLinkCode('ABCD-EFGH') });
  const fake = fakeLogins();
  for (let i = 0; i < 2; i += 1) await assert.rejects(signup.signUpWithCode(req, body({ code: 'WXYZ-2345' }), fake.deps), (e) => e.statusCode === 400 && e.message === link.WRONG_CODE);
  await assert.rejects(signup.signUpWithCode(req, body({ code: 'ABC' }), fake.deps), (e) => e.message === link.WRONG_CODE);
  assert.deepEqual(fake.made, []);
  assert.equal(state.attempts, 6); // the device address and the email each count
  await assert.rejects(signup.signUpWithCode(req, body(), fake.deps), (e) => e.statusCode === 429);
  reset({ codeHash: link.hashLinkCode('ABCD-EFGH'), linkedPatient: true });
  await assert.rejects(signup.signUpWithCode(req, body(), fake.deps), (e) => e.message === link.WRONG_CODE);
  assert.deepEqual(fake.made, []);
});

test('sign-up: an email that already has an app account is told to sign in and link; bad details are refused first', async () => {
  reset({ codeHash: link.hashLinkCode('ABCD-EFGH'), emailTaken: true });
  const fake = fakeLogins();
  await assert.rejects(signup.signUpWithCode(req, body(), fake.deps), (e) => e.statusCode === 409 && /Link my hospital record/.test(e.message));
  reset({ codeHash: link.hashLinkCode('ABCD-EFGH') });
  await assert.rejects(signup.signUpWithCode(req, body({ password: 'short' }), fake.deps), (e) => e.statusCode === 400 && /at least 8/.test(e.message));
  await assert.rejects(signup.signUpWithCode(req, body({ email: 'not-an-email' }), fake.deps), (e) => /valid email/.test(e.message));
  await assert.rejects(signup.signUpWithCode(req, body({ patientId: PATIENT }), fake.deps), (e) => e.statusCode === 400);
  assert.deepEqual(fake.made, []);
  assert.equal(state.attempts, 0);
});

test('sign-up: if the code is used by someone else a moment later, the new login is removed again', async () => {
  reset({ codeHash: link.hashLinkCode('ABCD-EFGH') });
  const fake = fakeLogins();
  const original = fake.deps.createLogin;
  fake.deps.createLogin = async (...args) => { const id = await original(...args); state.codeHash = 'someone-else-used-it'; return id; };
  await assert.rejects(signup.signUpWithCode(req, body(), fake.deps), (e) => e.message === link.WRONG_CODE);
  assert.deepEqual(fake.removed, ['c1000000-0000-4000-8000-000000000001']);
  assert.deepEqual(fake.signedIn, []);
});
