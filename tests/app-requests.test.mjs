// FIX-LIST 1 (owner 2026-12-07): patient-app requests: reminder after 2 working hours (note 130), department head and
// administrators after 4 working hours, automatic cancel 2 hours before the time. Fake database.
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

const sourceUrl = (p) => pathToFileURL(path.resolve(process.cwd(), p)).href;
let rows = [];
let calls = [];
const fakeClient = { query: async (sql, params) => { calls.push({ sql, params }); return { rowCount: 1, rows: [{ id: 'x' }] }; } };
mock.module(sourceUrl('src/lib/database.ts'), {
  namedExports: {
    query: async (sql, params) => { calls.push({ sql, params }); return { rows: /FROM hms.appointments a JOIN hms.facilities f/.test(sql) ? rows : [], rowCount: rows.length }; },
    transaction: async (fn) => fn(fakeClient),
  },
});
const { workingMinutesBetween, workingHoursOf, sweepAppRequests, DEFAULT_WORKING_HOURS, NOT_CONFIRMED_TEXT } = await import('../src/modules/appointments/app-requests.ts');

// Hargeisa is UTC+3. 2026-12-07 is a Monday; 2026-12-11 is a Friday.
const at = (local) => new Date(`${local}+03:00`);

test('working minutes count only working days and hours (Hargeisa time)', () => {
  assert.equal(workingMinutesBetween(at('2026-12-07T09:00:00'), at('2026-12-07T10:30:00')), 90);
  // Asked at 16:30 on Monday: 30 minutes on Monday, then from 08:00 on Tuesday.
  assert.equal(workingMinutesBetween(at('2026-12-07T16:30:00'), at('2026-12-08T08:45:00')), 75);
  // Asked at night: counting starts at 08:00 the next working day.
  assert.equal(workingMinutesBetween(at('2026-12-07T22:00:00'), at('2026-12-08T07:59:00')), 0);
  // Friday is not a working day by default.
  assert.equal(workingMinutesBetween(at('2026-12-11T09:00:00'), at('2026-12-11T15:00:00')), 0);
  assert.deepEqual(DEFAULT_WORKING_HOURS.days, [6, 0, 1, 2, 3, 4]);
});

test('a facility can set its own working hours; bad values fall back to the default', () => {
  const wh = workingHoursOf({ workingHours: { days: [5], start: '10:00', end: '12:00' } });
  assert.equal(workingMinutesBetween(at('2026-12-11T09:00:00'), at('2026-12-11T15:00:00'), wh), 120);
  assert.deepEqual(workingHoursOf({ workingHours: { days: [9], start: '10:00', end: '09:00' } }), DEFAULT_WORKING_HOURS);
  assert.deepEqual(workingHoursOf(null), DEFAULT_WORKING_HOURS);
});

const base = { organization_id: 'o1', facility_id: 'f1', department_id: 'd1', patient_id: 'p1', f_meta: {}, clinic: 'TEST-Clinic' };
const notified = () => calls.filter((c) => /INSERT INTO hms.notifications/.test(c.sql)).map((c) => ({ type: c.params[4], roles: c.params[9] }));

test('after 2 working hours: reminder to reception only, once (note 130)', async () => {
  calls = []; rows = [{ ...base, id: 'a1', created_at: at('2026-12-07T09:00:00'), scheduled_start: at('2026-12-10T10:00:00'), metadata: {} }];
  assert.deepEqual(await sweepAppRequests(at('2026-12-07T10:30:00')), { reminded: 0, escalated: 0, cancelled: 0 }, 'not after 1.5 hours');
  const done = await sweepAppRequests(at('2026-12-07T11:05:00'));
  assert.deepEqual(done, { reminded: 1, escalated: 0, cancelled: 0 });
  assert.deepEqual(notified(), [{ type: 'appointments.app_request_reminder', roles: ['receptionist'] }]);
  calls = []; rows[0].metadata = { receptionRemindedAt: 'x' };
  assert.deepEqual(await sweepAppRequests(at('2026-12-07T11:30:00')), { reminded: 0, escalated: 0, cancelled: 0 });
});

test('nothing before 2 working hours, even many hours later at night', async () => {
  calls = []; rows = [{ ...base, id: 'a2', created_at: at('2026-12-07T16:30:00'), scheduled_start: at('2026-12-10T10:00:00'), metadata: {} }];
  assert.deepEqual(await sweepAppRequests(at('2026-12-08T07:00:00')), { reminded: 0, escalated: 0, cancelled: 0 });
});

test('after 4 working hours: department head (of this clinic) and administrators, once', async () => {
  calls = []; rows = [{ ...base, id: 'a3', created_at: at('2026-12-07T09:00:00'), scheduled_start: at('2026-12-10T10:00:00'), metadata: { receptionRemindedAt: 'x' } }];
  assert.deepEqual(await sweepAppRequests(at('2026-12-07T13:10:00')), { reminded: 0, escalated: 1, cancelled: 0 });
  const n = calls.find((c) => /INSERT INTO hms.notifications/.test(c.sql));
  assert.deepEqual(n.params[9], ['department-head', 'admin']);
  assert.equal(n.params[3], true, 'the department head must be of this clinic');
  assert.equal(n.params[7], 'high');
  calls = []; rows[0].metadata = { escalatedAt: 'x' };
  assert.deepEqual(await sweepAppRequests(at('2026-12-07T15:00:00')), { reminded: 0, escalated: 0, cancelled: 0 });
});

test('2 hours before the time: cancelled with the patient message, reception told', async () => {
  calls = []; rows = [{ ...base, id: 'a4', created_at: at('2026-12-07T09:00:00'), scheduled_start: at('2026-12-07T12:00:00'), metadata: {} }];
  assert.deepEqual(await sweepAppRequests(at('2026-12-07T10:01:00')), { reminded: 0, escalated: 0, cancelled: 1 });
  const update = calls.find((c) => /SET status = 'cancelled'/.test(c.sql));
  assert.equal(update.params[1], NOT_CONFIRMED_TEXT);
  assert.match(NOT_CONFIRMED_TEXT, /choose another time/);
  assert.ok(calls.some((c) => /APPOINTMENT_REQUEST_AUTO_CANCELLED/.test(c.sql)));
  assert.deepEqual(notified(), [{ type: 'appointments.app_request_auto_cancelled', roles: ['receptionist'] }]);
});

test('a test run can limit the job to its own requests', async () => {
  calls = []; rows = [];
  await sweepAppRequests(new Date(), { onlyAppointmentIds: ['11111111-1111-4111-8111-111111111111'] });
  assert.deepEqual(calls[0].params, [['11111111-1111-4111-8111-111111111111']]);
});
