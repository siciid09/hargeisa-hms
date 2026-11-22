// Ambulance caller details, fuel log and patient-app requests (backlog 2026-11-21 item 8).
// No database: the client is mocked.
// Run: node --experimental-test-module-mocks --experimental-loader ./tests/helpers/ts-alias-loader.mjs --test tests/ambulance-caller-patient-app.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (p) => pathToFileURL(path.resolve(process.cwd(), p)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const FAC = 'f1000000-0000-4000-8000-000000000001';
const PATIENT = 'd0000000-0000-4000-8000-000000000001';
const APP_USER = 'b1000000-0000-4000-8000-000000000001';
const AMB = 'e1000000-0000-4000-8000-000000000001';
const state = { sql: [], inserts: [], prior: null, lastOdometer: null };
const client = {
  async query(text, values = []) {
    state.sql.push(text);
    if (/FROM hms\.facilities f LEFT JOIN hms\.ambulances/.test(text)) return { rows: [{ id: FAC }] };
    if (/FROM hms\.ambulance_action_requests/.test(text)) return { rows: state.prior ? [state.prior] : [] };
    if (/INSERT INTO hms\.ambulance_action_requests/.test(text)) return { rows: [{ id: 'action-1' }] };
    if (/FROM hms\.patients p WHERE p\.id/.test(text)) return { rows: [{ name: 'TEST-Patient App', phone: '+252 63 400 0000' }] };
    if (/number_sequences/.test(text)) return { rows: [{ prefix: 'AMB-', value: 7, padding: 6 }] };
    if (/INSERT INTO hms\.ambulance_requests/.test(text)) { state.inserts.push(values); return { rows: [{ id: 'r1000000-0000-4000-8000-000000000001', status: 'requested' }] }; }
    if (/FROM hms\.app_users u/.test(text)) return { rows: [{ app_user_id: APP_USER, staff_id: 's1' }] };
    if (/SELECT 1 FROM hms\.ambulances a/.test(text)) return { rowCount: 1, rows: [{}] };
    if (/SELECT odometer_km FROM hms\.ambulance_usage_logs/.test(text)) return { rows: state.lastOdometer === null ? [] : [{ odometer_km: String(state.lastOdometer) }] };
    if (/INSERT INTO hms\.ambulance_usage_logs/.test(text)) { state.inserts.push(values); return { rows: [{ id: 'u1' }] }; }
    return { rows: [], rowCount: 1 };
  },
};
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: (t, v) => client.query(t, v), transaction: async (fn) => fn(client) } });
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), { namedExports: { writeAuditEvent: async () => {}, recordAuditEvent: async () => {} } });

const service = await import('../src/modules/ambulance/ambulance.service.ts');
const identity = { appUserId: APP_USER, patientId: PATIENT, organizationId: ORG };
const reset = () => Object.assign(state, { sql: [], inserts: [], prior: null, lastOdometer: null });

test('patient app request: filed for the linked patient, caller from the record, GPS kept, audited', async () => {
  reset();
  const result = await service.createPatientAppRequest(identity, 'TEST-key-0001', { reason: 'TEST- chest pain', pickupLatitude: 9.5624, pickupLongitude: 44.0770 });
  assert.equal(result.status, 'requested');
  const values = state.inserts[0];
  assert.equal(values[1], PATIENT);
  assert.equal(values[4], 'emergency');
  assert.deepEqual(values.slice(-4), ['TEST-Patient App', '+252 63 400 0000', 9.5624, 44.077]);
  assert.ok(state.sql.some((s) => /INSERT INTO hms\.audit_logs/.test(s)));
});

test('patient app request needs a reason, a place, an idempotency key and only known fields', async () => {
  reset();
  await assert.rejects(service.createPatientAppRequest(identity, 'TEST-key-0002', { reason: 'TEST- x' }), (e) => e.statusCode === 400 && /pickup address or share/.test(e.message));
  await assert.rejects(service.createPatientAppRequest(identity, 'TEST-key-0003', { pickupLocation: 'TEST- Jigjiga Yar' }), (e) => e.statusCode === 400);
  await assert.rejects(service.createPatientAppRequest(identity, 'short', { reason: 'TEST- x', pickupLocation: 'TEST- road' }), (e) => e.statusCode === 400 && /Idempotency-Key/.test(e.message));
  await assert.rejects(service.createPatientAppRequest(identity, 'TEST-key-0004', { reason: 'TEST- x', pickupLocation: 'TEST- road', patientId: PATIENT }), (e) => e.statusCode === 400);
  await assert.rejects(service.createPatientAppRequest(identity, 'TEST-key-0005', { reason: 'TEST- x', pickupLatitude: 95, pickupLongitude: 44 }), (e) => e.statusCode === 400);
  await assert.rejects(service.createPatientAppRequest(identity, 'TEST-key-0006', { reason: 'TEST- x', pickupLatitude: 9.5 }), (e) => e.statusCode === 400 && /both/.test(e.message));
  assert.equal(state.inserts.length, 0);
});

test('a repeated patient app request with the same key returns the first result', async () => {
  reset();
  const crypto = await import('node:crypto');
  const body = { reason: 'TEST- fall', pickupLocation: 'TEST- market' };
  const stable = (v) => Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v);
  state.prior = { id: 'action-0', request_hash: crypto.createHash('sha256').update(stable(body)).digest('hex'), status: 'completed', outcome: { id: 'r-first', resourceType: 'ambulance_request', status: 'requested' } };
  const result = await service.createPatientAppRequest(identity, 'TEST-key-0007', body);
  assert.equal(result.id, 'r-first');
  assert.equal(state.inserts.length, 0);
});

test('fuel log refuses an odometer that goes down and an empty entry', async () => {
  reset(); state.lastOdometer = 125400;
  const scope = { organizationId: ORG, authUserId: 'auth' };
  await assert.rejects(service.recordUsage(scope, AMB, FAC, 'TEST-key-0008', { odometerKm: 125000 }), (e) => e.statusCode === 400 && /cannot go down/.test(e.message));
  await assert.rejects(service.recordUsage(scope, AMB, FAC, 'TEST-key-0009', { reason: 'TEST- nothing' }), (e) => e.statusCode === 400);
  const ok = await service.recordUsage(scope, AMB, FAC, 'TEST-key-0010', { odometerKm: 125480, fuelAdded: 40 });
  assert.equal(ok.status, 'recorded');
  assert.deepEqual(state.inserts.at(-1).slice(0, 5), [AMB, 125480, 40, 'litres', APP_USER]);
});
