// Account administration (backlog 2026-11-21 item 5): edit name/phone, suspend/reactivate,
// temporary password, history. No database: the client and the sign-in service are mocked.
// Run: node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/user-account-admin.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (p) => pathToFileURL(path.resolve(process.cwd(), p)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const USER = 'b1000000-0000-4000-8000-000000000001';
const auth = { userId: 'admin-auth', organizationId: ORG };
const state = { account: null, sql: [], audits: [], bans: [] };
const account = (over = {}) => ({ id: USER, auth_user_id: 'target-auth', email: 'test-x@example.com', phone: null, status: 'active', staff_id: 's1', first_name: 'TEST-A', middle_name: null, last_name: null, display_name: null, ...over });
const client = {
  async query(text, values) {
    state.sql.push([text, values]);
    if (/FROM hms\.app_users u JOIN hms\.staff s/.test(text)) return { rows: state.account ? [state.account] : [] };
    if (/UPDATE hms\.app_users SET status/.test(text)) { state.account = { ...state.account, status: /'suspended'/.test(text) ? 'suspended' : 'active' }; return { rows: [] }; }
    return { rows: [], rowCount: 1 };
  },
};
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: (t, v) => client.query(t, v), transaction: async (fn) => fn(client) } });
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), { namedExports: { writeAuditEvent: async (_c, e) => { state.audits.push(e); }, recordAuditEvent: async () => {} } });
mock.module(sourceUrl('src/lib/authorization.ts'), { namedExports: { requirePermission: async () => auth, requireAllPermissions: async () => auth, checkPermission: async () => ({ allowed: true }) } });

const admin = await import('../src/modules/users/user-account-admin.ts');
const users = await import('../src/modules/users/user.service.ts');
const reset = (over) => Object.assign(state, { account: account(over), sql: [], audits: [], bans: [] });
const fakeAuth = (fail = false) => ({ updateAuthLogin: async (id, patch) => { if (fail) throw new Error('down'); state.bans.push([id, patch]); } });

test('suspend needs a reason, blocks at once, bans sign-in and is audited', async () => {
  reset();
  await assert.rejects(admin.suspendAccount(auth, USER, {}, fakeAuth()), (e) => e.statusCode === 400);
  const result = await admin.suspendAccount(auth, USER, { reason: 'TEST- left' }, fakeAuth());
  assert.deepEqual(result, { id: USER, status: 'suspended', signInBlocked: true });
  assert.equal(state.account.status, 'suspended');
  assert.deepEqual(state.bans, [['target-auth', { ban_duration: '876000h' }]]);
  assert.equal(state.audits[0].action, 'user.suspended');
  assert.equal(state.audits[0].reason, 'TEST- left');
});

test('suspend still blocks when the sign-in service is down, and says so', async () => {
  reset();
  const result = await admin.suspendAccount(auth, USER, { reason: 'TEST- left' }, fakeAuth(true));
  assert.equal(result.signInBlocked, false);
  assert.equal(state.account.status, 'suspended');
});

test('admins cannot suspend themselves or suspend twice', async () => {
  reset({ auth_user_id: 'admin-auth' });
  await assert.rejects(admin.suspendAccount(auth, USER, { reason: 'TEST- x' }, fakeAuth()), (e) => e.statusCode === 409 && /your own/.test(e.message));
  reset({ status: 'suspended' });
  await assert.rejects(admin.suspendAccount(auth, USER, { reason: 'TEST- x' }, fakeAuth()), (e) => e.statusCode === 409);
});

test('reactivate lifts the ban first; if that fails the account stays suspended', async () => {
  reset({ status: 'suspended' });
  await assert.rejects(admin.reactivateAccount(auth, USER, {}, fakeAuth(true)));
  assert.equal(state.account.status, 'suspended');
  assert.equal(state.audits.length, 0);
  const result = await admin.reactivateAccount(auth, USER, {}, fakeAuth());
  assert.equal(result.status, 'active');
  assert.deepEqual(state.bans, [['target-auth', { ban_duration: 'none' }]]);
  assert.equal(state.audits[0].action, 'user.reactivated');
});

test('temporary password follows the onboarding rules and forces a change at next sign-in', async () => {
  reset();
  await assert.rejects(admin.setTemporaryPassword(auth, USER, { temporaryPassword: 'short1' }, fakeAuth()), (e) => e.statusCode === 400);
  await admin.setTemporaryPassword(auth, USER, { temporaryPassword: 'Kq7mPx2rTw9z' }, fakeAuth());
  assert.deepEqual(state.bans, [['target-auth', { password: 'Kq7mPx2rTw9z', app_metadata: { must_change_password: true } }]]);
  assert.equal(state.audits[0].action, 'user.temporary_password_set');
  assert.doesNotMatch(JSON.stringify(state.audits), /Kq7mPx2rTw9z/);
  reset({ auth_user_id: 'admin-auth' });
  await assert.rejects(admin.setTemporaryPassword(auth, USER, { temporaryPassword: 'Kq7mPx2rTw9z' }, fakeAuth()), (e) => e.statusCode === 409);
});

test('name and phone update the staff record and the account, with old and new values audited', async () => {
  reset();
  const saved = await admin.updateAccountProfile(auth, USER, { firstName: 'TEST-Amina', fatherName: 'Ahmed', phone: '+252 63 412 3456' });
  assert.deepEqual(saved, { id: USER, first_name: 'TEST-Amina', middle_name: 'Ahmed', last_name: null, phone: '+252 63 412 3456' });
  assert.ok(state.sql.some(([t]) => /UPDATE hms\.staff SET first_name/.test(t)));
  assert.equal(state.audits[0].action, 'user.profile_updated');
  assert.equal(state.audits[0].oldValues.first_name, 'TEST-A');
  await assert.rejects(admin.updateAccountProfile(auth, USER, { firstName: '' }), (e) => e.statusCode === 400);
  await assert.rejects(admin.updateAccountProfile(auth, USER, { firstName: 'X', phone: 'call me' }), (e) => e.statusCode === 400);
});

test('the generic user PATCH can no longer change status or the sign-in link', async () => {
  for (const body of [{ status: 'active' }, { authUserId: 'c1000000-0000-4000-8000-000000000001' }]) {
    await assert.rejects(users.updateAppUserService({ userId: 'x', organizationId: ORG }, USER, body), (e) => e.statusCode === 400 && /Suspend/.test(e.message));
  }
});

test('unknown users are not found in this organization', async () => {
  reset(); state.account = null;
  await assert.rejects(admin.suspendAccount(auth, USER, { reason: 'TEST- x' }, fakeAuth()), (e) => e.statusCode === 404);
  await assert.rejects(admin.suspendAccount(auth, 'not-a-uuid', { reason: 'TEST- x' }, fakeAuth()), (e) => e.statusCode === 400);
});
