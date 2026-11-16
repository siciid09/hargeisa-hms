// Source-contract test (no database): every query that grants HMS staff access
// must carry the shared active-employment condition from src/lib/staff-access.ts.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/staff-employment-access.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';

const calls = [];
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const SUB = 'b0000000-0000-4000-8000-000000000001';
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const FACILITY = 'a2000000-0000-4000-8000-0000000000a1';

const fakeQuery = async (text, values) => {
  calls.push({ text, values });
  if (/AS allowed/.test(text)) return { rows: [{ allowed: true }], rowCount: 1 };
  return {
    rows: [{ organization_id: ORG, organization_name: 'Synthetic', role_code: 'doctor', role_name: 'Doctor', code: 'patients.read' }],
    rowCount: 1,
  };
};

mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: fakeQuery, transaction: async (fn) => fn({ query: fakeQuery }) } });
mock.module('jose', {
  namedExports: {
    createRemoteJWKSet: () => ({}),
    jwtVerify: async (token) => ({ payload: { sub: token } }),
    errors: {
      JWTExpired: class extends Error {}, JWSSignatureVerificationFailed: class extends Error {}, JWTClaimValidationFailed: class extends Error {},
      JWTInvalid: class extends Error {}, JWSInvalid: class extends Error {}, JWKSNoMatchingKey: class extends Error {},
    },
  },
});

const { ACTIVE_STAFF_EMPLOYMENT_SQL, HOSPITAL_TIME_ZONE } = await import('../src/lib/staff-access.ts');
const { getAuthContext, getAuthenticatedUserId } = await import('../src/lib/auth.ts');
const repository = await import('../src/modules/rbac/authorization.repository.ts');

const request = (sub) => ({ headers: { get: (name) => (name.toLowerCase() === 'authorization' ? `Bearer ${sub}` : null) } });

test('the shared condition requires active employment and a future termination date on the Hargeisa calendar', () => {
  assert.equal(HOSPITAL_TIME_ZONE, 'Africa/Mogadishu');
  assert.match(ACTIVE_STAFF_EMPLOYMENT_SQL, /lower\(btrim\(s\.employment_status\)\)\s*=\s*'active'/);
  assert.match(ACTIVE_STAFF_EMPLOYMENT_SQL, /s\.termination_date IS NULL/);
  assert.match(ACTIVE_STAFF_EMPLOYMENT_SQL, /s\.termination_date > \(now\(\) AT TIME ZONE 'Africa\/Mogadishu'\)::date/);
});

test('every staff access query includes the shared employment condition', async () => {
  calls.length = 0;
  await getAuthContext(request(SUB));
  await repository.userBelongsToOrganization(SUB, ORG);
  await repository.findUnscopedUserPermissionCodes(SUB, ORG);
  await repository.checkUserPermission(SUB, ORG, 'patients.read', null, null);
  await repository.hasPermissionForActor({ query: fakeQuery }, SUB, ORG, 'patients.read', FACILITY, null);

  assert.equal(calls.length, 5);
  for (const { text } of calls) {
    assert.ok(text.includes(ACTIVE_STAFF_EMPLOYMENT_SQL), `query is missing the employment condition:\n${text}`);
    assert.match(text, /u\.status = 'active'/, 'the existing app-user status check must remain');
  }
});

test('the patient-portal token check does not consult staff records', async () => {
  calls.length = 0;
  assert.equal(await getAuthenticatedUserId(request(SUB)), SUB);
  assert.equal(calls.length, 0);
});
