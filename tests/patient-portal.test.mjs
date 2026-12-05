// Patient app Step 1 (owner decisions 2026-12-05): appointments asked for in the app, cancel until 2 hours
// before, receipts only, and never another patient's records.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const sourceUrl = (relative) => pathToFileURL(path.join(root, relative)).href;
const ME = { appUserId: 'a1000000-0000-4000-8000-000000000001', patientId: 'a2000000-0000-4000-8000-000000000002', organizationId: 'a3000000-0000-4000-8000-000000000003' };
const DEPT = 'a4000000-0000-4000-8000-000000000004';
const DOC = 'a5000000-0000-4000-8000-000000000005';
const APPT = 'a6000000-0000-4000-8000-000000000006';
const NOW = Date.parse('2026-12-05T08:00:00Z');
const state = { sql: [], audits: [], openRequests: 0, clash: false, appointment: null, slots: [] };
const handle = async (sql, params = []) => {
  state.sql.push({ sql, params });
  if (/FROM hms\.departments d JOIN hms\.facilities f/.test(sql)) return { rows: [{ facility_id: 'f1' }] };
  if (/count\(\*\) AS n FROM hms\.appointments WHERE patient_id = \$1 AND status = 'requested'/.test(sql)) return { rows: [{ n: String(state.openRequests) }] };
  if (/AND a\.scheduled_start < \$3::timestamptz/.test(sql)) return { rowCount: state.clash ? 1 : 0, rows: state.clash ? [{}] : [] };
  if (/INSERT INTO hms\.appointments/.test(sql)) return { rows: [{ id: APPT }] };
  if (/SELECT a\.status, a\.scheduled_start FROM hms\.appointments a/.test(sql)) return { rows: state.appointment && params[1] === state.appointment.patient_id ? [state.appointment] : [] };
  if (/FROM hms\.payments p/.test(sql)) return { rows: [{ id: 'p1', payment_number: 'RCT-1', paid_at: '2026-12-01T10:00:00Z', amount: '12.50', currency: 'USD', payment_method: 'cash', status: 'completed', reversed_at: null, invoice_number: 'INV-1', facility_name: 'TEST' }] };
  return { rows: [], rowCount: 1 };
};
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: handle, transaction: async (fn) => fn({ query: handle }) } });
mock.module(sourceUrl('src/modules/appointments/booking-slots.ts'), { namedExports: {
  appointmentReference: (id) => `APT-${id.slice(0, 8).toUpperCase()}`,
  listBookingOptions: async () => [],
  findFreeSlots: async () => ({ timezone: 'Africa/Mogadishu', days: [{ date: '2026-12-06', slots: state.slots }] }),
} });
mock.module(sourceUrl('src/modules/appointments/appointment.repository.ts'), { namedExports: {
  acquireProviderAppointmentLock: async () => undefined,
  writeAppointmentAuditLog: async (_c, entry) => { state.audits.push(entry); },
} });
mock.module(sourceUrl('src/lib/auth.ts'), { namedExports: { getAuthenticatedUserId: async () => 'auth-user' } });
mock.module(sourceUrl('src/modules/patient-health/patient-health.repository.ts'), { namedExports: { findPatientForAuthUser: async () => ME } });
const portal = await import('../src/modules/patient-portal/patient-portal.ts');
const reset = () => Object.assign(state, { sql: [], audits: [], openRequests: 0, clash: false, appointment: null,
  slots: [{ start: '2026-12-06T07:00:00.000Z', end: '2026-12-06T07:20:00.000Z', providerStaffId: DOC, providerName: 'TEST-Doctor', locationId: null, locationName: null }] });

test('a request holds a real free time, waits for reception, and is recorded', async () => {
  reset();
  const r = await portal.requestAppointment(ME, { departmentId: DEPT, providerStaffId: DOC, start: '2026-12-06T07:00:00.000Z', reason: 'TEST- check-up' }, NOW);
  assert.equal(r.status, 'requested');
  const insert = state.sql.find((s) => /INSERT INTO hms\.appointments/.test(s.sql));
  assert.equal(insert.params[1], ME.patientId, 'always the linked patient');
  assert.match(insert.sql, /'requested'/);
  assert.equal(state.audits[0].action, 'APPOINTMENT_REQUESTED_BY_PATIENT');
});

test('requests: not a made-up time, not within 2 hours, not a taken time, at most 3 waiting', async () => {
  reset();
  await assert.rejects(portal.requestAppointment(ME, { departmentId: DEPT, providerStaffId: DOC, start: '2026-12-06T07:05:00.000Z' }, NOW), /no longer free/);
  await assert.rejects(portal.requestAppointment(ME, { departmentId: DEPT, providerStaffId: DOC, start: '2026-12-05T09:00:00.000Z' }, NOW), /at least 2 hours/);
  reset(); state.clash = true;
  await assert.rejects(portal.requestAppointment(ME, { departmentId: DEPT, providerStaffId: DOC, start: '2026-12-06T07:00:00.000Z' }, NOW), /no longer free/);
  reset(); state.openRequests = 3;
  await assert.rejects(portal.requestAppointment(ME, { departmentId: DEPT, providerStaffId: DOC, start: '2026-12-06T07:00:00.000Z' }, NOW), /already have 3 requests/);
  await assert.rejects(portal.requestAppointment(ME, { patientId: 'someone-else', departmentId: DEPT, providerStaffId: DOC, start: '2026-12-06T07:00:00.000Z' }, NOW), /Choose a clinic/);
});

test('cancel: own appointment only, until 2 hours before', async () => {
  reset(); state.appointment = { status: 'booked', scheduled_start: '2026-12-06T07:00:00Z', patient_id: ME.patientId };
  assert.equal((await portal.cancelMyAppointment(ME, APPT, { reason: 'TEST- travelling' }, NOW)).status, 'cancelled');
  assert.equal(state.audits[0].action, 'APPOINTMENT_CANCELLED_BY_PATIENT');
  reset(); state.appointment = { status: 'booked', scheduled_start: '2026-12-05T09:30:00Z', patient_id: ME.patientId };
  await assert.rejects(portal.cancelMyAppointment(ME, APPT, {}, NOW), /less than 2 hours/);
  reset(); state.appointment = { status: 'booked', scheduled_start: '2026-12-06T07:00:00Z', patient_id: 'another-patient' };
  await assert.rejects(portal.cancelMyAppointment(ME, APPT, {}, NOW), /not found/); // another patient's appointment looks like none
  reset(); state.appointment = { status: 'completed', scheduled_start: '2026-12-06T07:00:00Z', patient_id: ME.patientId };
  await assert.rejects(portal.cancelMyAppointment(ME, APPT, {}, NOW), /cannot be cancelled/);
});

test('receipts and appointment lists are for the linked patient only', async () => {
  reset();
  const receipts = await portal.listMyReceipts(ME);
  assert.deepEqual(receipts[0], { id: 'p1', receiptNumber: 'RCT-1', paidAt: '2026-12-01T10:00:00.000Z', amount: 12.5, currency: 'USD', method: 'cash', cancelled: false, cancelledAt: null, invoiceNumber: 'INV-1', facility: 'TEST' });
  await portal.listMyAppointments(ME, NOW);
  for (const { sql, params } of state.sql) { assert.equal(params[0], ME.patientId); assert.equal(params[1], ME.organizationId); assert.doesNotMatch(sql, /\.\*/); }
});
