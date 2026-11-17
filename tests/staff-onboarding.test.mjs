// Staff onboarding tests (no database, no Supabase): validation, preconditions, atomic
// create/link/assign with audit, clean-up of the auth login on failure, permissions, and the
// first-login password lock.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/staff-onboarding.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const STAFF = 'b2000000-0000-4000-8000-000000000001';
const ROLE_A = 'c3000000-0000-4000-8000-000000000001';
const ROLE_B = 'c3000000-0000-4000-8000-000000000002';
const auth = { userId: 'admin-auth', organizationId: ORG };

const state = {};
const reset = (over = {}) => Object.assign(state, { staff: { id: STAFF, user_id: null, display_name: 'TEST-New Nurse', first_name: 'TEST-New', last_name: 'Nurse', active: true },
  roles: [{ id: ROLE_A, code: 'nurse', name: 'Nurse' }, { id: ROLE_B, code: 'midwife', name: 'Midwife' }], emailTaken: false, failInsert: false,
  sql: [], audits: [], created: [], deleted: [], permissions: [] }, over);
const client = {
  async query(text, values) {
    state.sql.push(text);
    if (/FROM hms\.staff s WHERE s\.id = \$1/.test(text)) return { rows: state.staff ? [state.staff] : [] };
    if (/FROM hms\.roles/.test(text)) { const rows = state.roles.filter((r) => values[0].includes(r.id)); return { rows, rowCount: rows.length }; }
    if (/FROM hms\.app_users WHERE lower\(email\)/.test(text)) return { rowCount: state.emailTaken ? 1 : 0, rows: [] };
    if (/SELECT id, user_id FROM hms\.staff/.test(text)) return { rows: state.staff ? [{ id: STAFF, user_id: state.staff.user_id }] : [] };
    if (/INSERT INTO hms\.app_users/.test(text)) { if (state.failInsert) throw new Error('insert failed'); return { rows: [{ id: 'app-user-1' }] }; }
    if (/UPDATE hms\.staff SET user_id/.test(text)) return { rowCount: 1, rows: [] };
    if (/INSERT INTO hms\.user_roles/.test(text)) return { rowCount: 1, rows: [] };
    throw new Error(`unexpected SQL: ${text.slice(0, 70)}`);
  },
};
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: (t, v) => client.query(t, v), transaction: async (fn) => fn(client) } });
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), { namedExports: { writeAuditEvent: async (_c, e) => { state.audits.push(e); }, recordAuditEvent: async () => {}, resolveActorStaffId: async () => 's' } });
mock.module(sourceUrl('src/lib/authorization.ts'), { namedExports: {
  requireAllPermissions: async (_r, codes) => { state.permissions.push(...codes); return auth; }, requirePermission: async () => auth, requireAnyPermission: async () => auth, checkPermission: async () => ({ allowed: true }) } });
const mod = await import('../src/modules/staff/staff-onboarding.ts');
const deps = { createAuthLogin: async (email, password) => { state.created.push({ email, password }); return 'auth-new-1'; }, deleteAuthLogin: async (id) => { state.deleted.push(id); } };
const good = { email: ' New.Nurse@Example.test ', temporaryPassword: 'Kq7-wm2Pz-9x4R', roleIds: [ROLE_A, ROLE_B] };

test('creates the login, links it and assigns roles in one audited step', async () => {
  reset();
  const r = await mod.onboardStaffLogin(auth, STAFF, good, deps);
  assert.deepEqual(state.created, [{ email: 'new.nurse@example.test', password: 'Kq7-wm2Pz-9x4R' }]);
  assert.equal(r.mustChangePassword, true);
  assert.deepEqual(r.roles.map((x) => x.code), ['nurse', 'midwife']);
  assert.equal(state.sql.filter((s) => /INSERT INTO hms\.user_roles/.test(s)).length, 2);
  assert.ok(state.sql.some((s) => /UPDATE hms\.staff SET user_id/.test(s)));
  assert.deepEqual(state.audits.map((a) => a.action), ['staff.login_created', 'staff.user_linked', 'user_role.assigned', 'user_role.assigned']);
  assert.doesNotMatch(JSON.stringify(state.audits), /Kq7-wm2Pz-9x4R/, 'the temporary password is never audited');
});

test('weak or invalid input is refused before any login is created', async () => {
  for (const body of [{ ...good, email: 'nope' }, { ...good, temporaryPassword: 'short1' }, { ...good, temporaryPassword: 'onlyletterspassword' },
    { ...good, temporaryPassword: 'new.nurse2026x' }, { ...good, roleIds: [] }, { ...good, extra: 1 }]) {
    reset();
    await assert.rejects(mod.onboardStaffLogin(auth, STAFF, body, deps), (e) => e.statusCode === 400, JSON.stringify(body));
    assert.equal(state.created.length, 0);
  }
});

test('preconditions: unknown staff 404; not employed, already linked or email taken 409; foreign role 400', async () => {
  reset({ staff: null }); await assert.rejects(mod.onboardStaffLogin(auth, STAFF, good, deps), (e) => e.statusCode === 404);
  reset({ staff: { ...state.staff, active: false } }); await assert.rejects(mod.onboardStaffLogin(auth, STAFF, good, deps), (e) => e.statusCode === 409);
  reset(); state.staff.user_id = 'someone'; await assert.rejects(mod.onboardStaffLogin(auth, STAFF, good, deps), (e) => e.statusCode === 409 && /already has a login/.test(e.message));
  reset({ emailTaken: true }); await assert.rejects(mod.onboardStaffLogin(auth, STAFF, good, deps), (e) => e.statusCode === 409);
  reset({ roles: [{ id: ROLE_A, code: 'nurse', name: 'Nurse' }] }); await assert.rejects(mod.onboardStaffLogin(auth, STAFF, good, deps), (e) => e.statusCode === 400);
  assert.equal(state.created.length, 0);
});

test('if the database step fails, the new auth login is deleted again', async () => {
  reset({ failInsert: true });
  await assert.rejects(mod.onboardStaffLogin(auth, STAFF, good, deps));
  assert.deepEqual(state.deleted, ['auth-new-1']);
});

test('handler needs users.create + staff.user_link.manage + users.role.manage', async () => {
  reset();
  const req = { json: async () => good, headers: new Headers() };
  const original = mod.createAuthLogin;
  void original;
  state.permissions = [];
  await mod.onboardStaffLoginHandler(req, { staffId: STAFF }).catch(() => undefined);
  assert.deepEqual(state.permissions, ['users.create', 'staff.user_link.manage', 'users.role.manage']);
});

test('temporary-password rules', () => {
  assert.equal(mod.temporaryPasswordProblem('Kq7-wm2Pz-9x4R', 'a@b.test'), null);
  assert.match(mod.temporaryPasswordProblem('abc123', 'a@b.test'), /10 characters/);
  assert.match(mod.temporaryPasswordProblem('abcdefghijkl', 'a@b.test'), /letters and digits/);
  assert.match(mod.temporaryPasswordProblem('amina-2026-xyz', 'amina@b.test'), /email name/);
});

test('first-login lock: every staff API refuses a flagged token; password change lifts the flag', async () => {
  const authSrc = await readFile('src/lib/auth.ts', 'utf8');
  assert.match(authSrc, /app_metadata[^\n]*must_change_password === true\)\s*\{\s*throw new PasswordChangeRequiredError\(\)/);
  assert.match(authSrc, /if \(error instanceof AppError\) \{\s*throw error;/, 'the lock is not swallowed into a generic 401');
  const profile = await readFile('src/modules/profile/profile.service.ts', 'utf8');
  assert.match(profile, /must_change_password === true\) \{\s*await clearMustChangePassword/);
  assert.match(profile, /app_metadata: \{ must_change_password: false \}/);
  const svc = await readFile('src/modules/staff/staff-onboarding.ts', 'utf8');
  assert.match(svc, /app_metadata: \{ must_change_password: true \}/);
  const login = await readFile('src/modules/auth/auth.service.ts', 'utf8');
  assert.match(login, /mustChangePassword: user\?\.app_metadata\?\.must_change_password === true/);
});
