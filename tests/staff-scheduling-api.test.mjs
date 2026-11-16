import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const controller = await readFile(new URL('../src/modules/staff-scheduling/staff-scheduling.controller.ts', import.meta.url), 'utf8');
const service = await readFile(new URL('../src/modules/staff-scheduling/staff-scheduling.service.ts', import.meta.url), 'utf8');
const migration = await readFile(new URL('../database/migrations/20261007_staff_scheduling_attendance_workflow.sql', import.meta.url), 'utf8');
const routes = [
  'staff-scheduling/route.ts', 'staff-scheduling/[...path]/route.ts', 'attendance/route.ts', 'attendance/[...path]/route.ts',
  'leave-requests/route.ts', 'leave-requests/[...path]/route.ts',
];

test('all collection and explicit action routes are registered', async () => {
  const sources = await Promise.all(routes.map((route) => readFile(new URL(`../src/app/api/v1/${route}`, import.meta.url), 'utf8')));
  assert.equal(sources.length, 6);
  assert.ok(sources.every((source) => source.includes('handleStaffSchedulingRequest')));
  for (const path of ['reschedule','reassign','cancel','missed','clock-in','clock-out','correction-request','corrections','leave-requests']) assert.ok(controller.includes(path));
});

test('actions use separate scheduling, attendance, and leave permissions', () => {
  for (const permission of ['staff_scheduling.read','staff_scheduling.create','staff_scheduling.assign','staff_scheduling.update','staff_scheduling.cancel','attendance.read','attendance.clock','attendance.correction_request','attendance.correction_review','leave_requests.read','leave_requests.create','leave_requests.review','leave_requests.approve','leave_requests.reject','leave_requests.cancel']) assert.ok(controller.includes(permission));
  assert.match(controller,/authorize\(req,\s*permission,\s*scope\.facility_id,\s*scope\.department_id\)/);
});

test('authenticated actor identity is looked up server-side and never accepted by clock input', () => {
  assert.match(service,/u\.auth_user_id=\$1::uuid[\s\S]*s\.organization_id=\$2::uuid/);
  const clockBody=service.slice(service.indexOf('export async function clock('),service.indexOf('export async function requestAttendanceCorrection'));
  assert.match(clockBody,/if\(shift\.staff_id!==actor\.staff_id\)/);
  assert.doesNotMatch(clockBody,/data\.staffId/);
});

test('idempotency keys are hashed, locked, and replayed only for an identical request', () => {
  assert.match(service,/pg_advisory_xact_lock/);
  assert.match(service,/createHash\('sha256'\)/);
  assert.match(service,/existing\.request_hash !== hash/);
  assert.match(service,/return existing\.response_json/);
});

test('mutating records require expected versions and lock the current row', () => {
  assert.match(service,/expectedVersion/);
  assert.match(service,/FOR UPDATE/);
  assert.match(service,/version changed; refresh and retry/);
});

test('organization scope comes from authenticated context and is included in reads', () => {
  assert.match(controller,/getAuthorizationContext\(req\)/);
  assert.match(service,/WHERE ss\.organization_id=\$1::uuid AND ss\.facility_id=\$2::uuid/);
  assert.match(service,/WHERE a\.organization_id=\$1::uuid AND a\.facility_id=\$2::uuid/);
  assert.match(service,/WHERE lr\.organization_id=\$1::uuid AND lr\.facility_id=\$2::uuid/);
});

test('API routes expose no generic PATCH or DELETE writes', async () => {
  const sources = await Promise.all(routes.map((route) => readFile(new URL(`../src/app/api/v1/${route}`, import.meta.url), 'utf8')));
  assert.ok(sources.every((source) => !/export\s+const\s+(PATCH|DELETE)/.test(source)));
});

test('legacy shift, attendance, and leave records are retained for explicit review', () => {
  assert.match(migration, /workflow_status text NOT NULL DEFAULT 'legacy_review'/);
  assert.match(migration, /SET workflow_status='legacy_review'/);
  assert.doesNotMatch(migration, /DELETE\s+FROM\s+hms\.(staff_shifts|attendance|leave_requests)/i);
  assert.match(migration, /attendance_staff_date_legacy_v1_uq/);
  assert.match(migration, /attendance_staff_date_shift_v1_uq/);
});

test('history and attendance clock events are protected as append-only', () => {
  for (const trigger of ['staff_scheduling_history_append_only','staff_attendance_events_append_only','leave_request_history_append_only','staff_shifts_protect_terminal_v1','attendance_protect_terminal_v1','leave_requests_protect_terminal_v1','attendance_correction_requests_decision_guard']) {
    assert.ok(migration.includes(trigger), `expected database guard ${trigger}`);
  }
  assert.match(migration, /BEFORE UPDATE OR DELETE ON hms\.staff_attendance_events/);
  assert.match(migration, /Staff scheduling records cannot be deleted/);
});

test('local timestamps and planned-time deltas come from the stored schedule timezone and timestamps', () => {
  assert.match(service, /AT TIME ZONE o\.timezone,'YYYY-MM-DD HH24:MI'/);
  assert.match(service, /check_in_offset_ms/);
  assert.match(service, /check_out_offset_ms/);
  assert.match(service, /AT TIME ZONE ss\.shift_timezone/);
  assert.match(service, /ss\.scheduled_end > \(\$4::date::timestamp AT TIME ZONE ss\.shift_timezone\)/);
  assert.match(service, /ss\.scheduled_start < \(\(\$5::date\+1\)::timestamp AT TIME ZONE ss\.shift_timezone\)/);
});

test('controlled shift transitions keep the existing status field aligned', () => {
  assert.match(service, /status=\$7,workflow_status=\$7/);
  assert.match(service, /status='in_progress',workflow_status='in_progress'/);
  assert.match(service, /status='completed',workflow_status='completed'/);
});
