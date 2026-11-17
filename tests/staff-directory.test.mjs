// Staff directory tests (no database): exposed fields, active-staff and tenant scope,
// on-duty rule, search escaping, authentication-only access.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/staff-directory.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const { UnauthorizedError } = await import('../src/lib/errors.ts');
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const calls = [];
let authFails = false;
mock.module(sourceUrl('src/lib/database.ts'), {
  namedExports: {
    query: async (text, values) => {
      calls.push({ text, values });
      return { rows: [
        { id: 's1', first_name: 'Amina', middle_name: null, last_name: 'Yusuf', display_name: null, professional_title: 'Midwife', phone: '+252 63 1234567', email: null,
          departments: [{ id: 'd1', name: 'Maternity', jobTitle: 'Senior midwife', primary: true }], shift_department: 'Maternity', shift_ends_at: new Date('2026-11-18T15:00:00Z') },
        { id: 's2', first_name: 'Omar', middle_name: 'A', last_name: 'Ali', display_name: '', professional_title: 'Doctor', phone: null, email: 'omar@example.test', departments: null, shift_department: null, shift_ends_at: null },
      ] };
    },
    transaction: async (fn) => fn({}),
  },
});
mock.module(sourceUrl('src/lib/auth.ts'), {
  namedExports: {
    getAuthContext: async () => { if (authFails) throw new UnauthorizedError('Token required.'); return { userId: 'u', organizationId: ORG, organizationName: 'H', role: 'nurse', roleName: 'Nurse' }; },
    getAuthenticatedUserId: async () => 'u',
  },
});
const dir = await import('../src/modules/staff/staff-directory.ts');

test('exposes only directory fields — never IDs, DOB, sex or licence data', async () => {
  calls.length = 0;
  await dir.getStaffDirectory(ORG, {});
  const sql = calls[0].text;
  for (const secret of ['national_id', 'passport_number', 'date_of_birth', 'sex_at_birth', 'license_number', 'license_expiry_date', 'employee_number', 'metadata', 's.*']) {
    assert.ok(!sql.includes(secret), `must not select ${secret}`);
  }
  assert.deepEqual([...dir.DIRECTORY_STAFF_COLUMNS].sort(), ['display_name', 'email', 'first_name', 'id', 'last_name', 'middle_name', 'phone', 'professional_title']);
});

test('scoped to the organization and to active employment', async () => {
  calls.length = 0;
  await dir.getStaffDirectory(ORG, {});
  assert.equal(calls[0].values[0], ORG);
  assert.match(calls[0].text, /s\.organization_id = \$1/);
  assert.match(calls[0].text, /lower\(btrim\(s\.employment_status\)\) = 'active'/);
  assert.match(calls[0].text, /termination_date/);
});

test('on duty = scheduled/in-progress shift covering now', async () => {
  calls.length = 0;
  const rows = await dir.getStaffDirectory(ORG, { onDuty: 'true' });
  assert.match(calls[0].text, /now\(\) >= sh\.scheduled_start AND now\(\) < sh\.scheduled_end/);
  assert.deepEqual(calls[0].values[4], ['scheduled', 'in_progress']);
  assert.equal(calls[0].values[3], true);
  assert.deepEqual(rows.map((r) => [r.name, r.onDuty, r.onDutyIn]), [['Amina Yusuf', true, 'Maternity'], ['Omar A Ali', false, null]]);
  assert.deepEqual(rows[1].departments, []);
});

test('search escapes LIKE wildcards; bad filters refused', async () => {
  calls.length = 0;
  await dir.getStaffDirectory(ORG, { q: '50%_off' });
  assert.equal(calls[0].values[1], '%50\\%\\_off%');
  await assert.rejects(dir.getStaffDirectory(ORG, { departmentId: 'nope' }), (e) => e.statusCode === 400);
  await assert.rejects(dir.getStaffDirectory(ORG, { nationalId: '1' }), (e) => e.statusCode === 400);
});

test('handler needs only a signed-in active staff session', async () => {
  const req = { headers: new Headers(), nextUrl: new URL('http://localhost/api/v1/staff-directory?q=ami') };
  authFails = false;
  assert.equal((await dir.staffDirectoryHandler(req)).status, 200);
  authFails = true;
  assert.equal((await dir.staffDirectoryHandler(req)).status, 401);
  authFails = false;
});
