// Routing test (no database): collection paths must not be mistaken for shift ids.
// Found in the 2026-11-17 role walkthrough: GET /api/v1/attendance and /api/v1/leave-requests
// answered 400 'shiftId must be a valid identifier' for every role.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/staff-scheduling-routing.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const FACILITY = '8a5bda3b-2e98-4e0a-8a90-e1892409fbd1';
const SHIFT = '11111111-2222-4333-8444-555555555555';
const calls = [];
const auth = { userId: 'u', organizationId: 'o', permissions: [] };
mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: { getAuthorizationContext: async () => auth, requirePermission: async () => auth, requireAnyPermission: async () => auth, checkPermission: async () => ({ allowed: true }) },
});
const spy = (name, value = []) => async () => { calls.push(name); return value; };
mock.module(sourceUrl('src/modules/staff-scheduling/staff-scheduling.service.ts'), {
  namedExports: {
    findShiftScope: spy('findShiftScope', { facility_id: FACILITY, department_id: null }), getShift: spy('getShift', {}), listShifts: spy('listShifts'),
    listAttendance: spy('listAttendance'), listLeaveRequests: spy('listLeaveRequests'), listAttendanceShifts: spy('listAttendanceShifts'), listAttendanceCorrections: spy('listAttendanceCorrections'),
  },
});
const { handleStaffSchedulingRequest } = await import('../src/modules/staff-scheduling/staff-scheduling.controller.ts');
const get = (segments, query) => handleStaffSchedulingRequest(
  { method: 'GET', headers: new Headers(), nextUrl: new URL(`http://h/api/v1/x?${query}`) },
  { params: Promise.resolve({ path: segments }) });

test('GET /attendance lists attendance (not a shift lookup)', async () => {
  calls.length = 0;
  const r = await get(['attendance'], `facilityId=${FACILITY}`);
  assert.equal(r.status, 200);
  assert.deepEqual(calls, ['listAttendance']);
});

test('GET /leave-requests lists leave requests (not a shift lookup)', async () => {
  calls.length = 0;
  const r = await get(['leave-requests'], `facilityId=${FACILITY}`);
  assert.equal(r.status, 200);
  assert.deepEqual(calls, ['listLeaveRequests']);
});

test('GET /staff-scheduling/{shiftId} still reads one shift', async () => {
  calls.length = 0;
  const r = await get([SHIFT], '');
  assert.equal(r.status, 200);
  assert.deepEqual(calls, ['findShiftScope', 'getShift']);
});
