// Maternity pathway tests (no database): dating rules, clinical alerts, stage order,
// registration rules, delivery with newborns, discharge requirements, permissions, audit.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/maternity.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const PREG = 'c8000000-0000-4000-8000-000000000001';
const PATIENT = 'd0000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-17T10:00:00.000Z');
const auth = { userId: 'auth-me', organizationId: ORG };

const state = { preg: null, openPregnancy: false, sex: 'female', labour: true, delivery: true, postnatal: true, dilation: '4', sql: [], audits: [], permissions: [] };
const client = {
  async query(text, values) {
    state.sql.push({ text, values });
    if (/SELECT sex_at_birth FROM hms\.patients/.test(text)) return { rows: values[1] === ORG ? [{ sex_at_birth: state.sex }] : [] };
    if (/status IN \('antenatal','in_labour','postnatal'\) LIMIT 1/.test(text)) return { rowCount: state.openPregnancy ? 1 : 0, rows: state.openPregnancy ? [{ antenatal_number: 'ANC-2026-00001' }] : [] };
    if (/pg_advisory_xact_lock/.test(text)) return { rows: [] };
    if (/count\(\*\) \+ 1 AS n/.test(text)) return { rows: [{ n: '2' }] };
    if (/FROM hms\.app_users u JOIN hms\.staff s/.test(text)) return { rows: [{ id: 'staff-1' }] };
    if (/INSERT INTO hms\.antenatal_records/.test(text)) return { rows: [{ id: PREG }] };
    if (/FOR UPDATE OF ar/.test(text)) return { rows: state.preg && values[1] === ORG ? [{ ...state.preg }] : [] };
    if (/UPDATE hms\.antenatal_records SET status/.test(text)) return { rowCount: state.preg && state.preg.status === values[1] ? 1 : 0 };
    if (/UPDATE hms\.antenatal_records SET para/.test(text)) { state.paraAdded = true; return { rowCount: 1 }; }
    if (/UPDATE hms\.antenatal_records SET blood_pressure/.test(text)) return { rowCount: 1 };
    if (/INSERT INTO hms\.labor_records/.test(text)) return { rows: [{ id: 'lab-1' }] };
    if (/FROM hms\.labor_records WHERE antenatal_id = \$1 AND status = 'active'/.test(text)) return { rows: state.labour ? [{ id: 'lab-1', metadata: { progress: [] }, cervical_dilation_cm: state.dilation, encounter_id: 'e1' }] : [] };
    if (/UPDATE hms\.labor_records/.test(text)) return { rowCount: 1 };
    if (/INSERT INTO hms\.delivery_records/.test(text)) return { rows: [{ id: 'del-1' }] };
    if (/INSERT INTO hms\.newborn_records/.test(text)) return { rows: [{ id: `nb-${values[5]}` }] };
    if (/FROM hms\.delivery_records WHERE antenatal_id/.test(text)) return { rows: state.delivery ? [{ id: 'del-1', delivery_at: '2026-11-15T10:00:00.000Z', labor_id: 'lab-1', encounter_id: 'e1' }] : [] };
    if (/INSERT INTO hms\.postpartum_records/.test(text)) return { rowCount: 1 };
    if (/SELECT 1 FROM hms\.postpartum_records/.test(text)) return { rowCount: state.postnatal ? 1 : 0 };
    if (/UPDATE hms\.postpartum_records/.test(text)) return { rowCount: 1 };
    throw new Error(`unexpected SQL: ${text.slice(0, 90)}`);
  },
};
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: (t, v) => client.query(t, v), transaction: async (fn) => fn(client) } });
mock.module(sourceUrl('src/modules/audit/audit.writer.ts'), {
  namedExports: { writeAuditEvent: async (_c, e) => { state.audits.push(e); }, recordAuditEvent: async () => {}, resolveActorStaffId: async () => 'staff-1' },
});
mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: { requirePermission: async (_r, code) => { state.permissions.push(code); return auth; }, requireAnyPermission: async () => auth, checkPermission: async () => ({ allowed: true }) },
});
const wf = await import('../src/modules/maternity/maternity.workflow.ts');
const maternity = await import('../src/modules/maternity/maternity.ts');
const reset = (status = 'antenatal', over = {}) => Object.assign(state, {
  preg: { id: PREG, patient_id: PATIENT, encounter_id: 'e1', status, lmp_date: '2026-03-01', edd_date: '2026-12-06', high_risk: false, high_risk_reasons: null, metadata: { alerts: [], history: [] } },
  openPregnancy: false, sex: 'female', labour: true, delivery: true, postnatal: true, dilation: '4', sql: [], audits: [], permissions: [], ...over });

test('dating: Naegele EDD, gestational age, both directions', () => {
  assert.equal(wf.eddFromLmp('2026-03-01'), '2026-12-06');
  assert.equal(wf.lmpFromEdd('2026-12-06'), '2026-03-01');
  assert.deepEqual(wf.gestationalAge('2026-03-01', null, NOW), { weeks: 37, days: 2 });
  assert.deepEqual(wf.gestationalAge(null, '2026-12-06', NOW), { weeks: 37, days: 2 });
  assert.equal(wf.gestationalAge('2027-01-01', null, NOW), null);
});

test('clinical thresholds', () => {
  assert.equal(wf.isHypertensive(140, 80), true); assert.equal(wf.isHypertensive(139, 89), false); assert.equal(wf.isHypertensive(120, 90), true);
  assert.equal(wf.isAbnormalFetalHeartRate(105), true); assert.equal(wf.isAbnormalFetalHeartRate(140), false); assert.equal(wf.isAbnormalFetalHeartRate(165), true);
  assert.equal(wf.isPostpartumHaemorrhage('spontaneous_vaginal', 500), true); assert.equal(wf.isPostpartumHaemorrhage('emergency_caesarean', 800), false); assert.equal(wf.isPostpartumHaemorrhage('elective_caesarean', 1000), true);
  assert.deepEqual(wf.newbornAlerts({ apgar5: 6, birthWeightG: 2400, resuscitationRequired: true }).length, 3);
  assert.deepEqual(wf.newbornAlerts({ apgar5: 9, birthWeightG: 3200 }), []);
});

test('stage order', () => {
  assert.deepEqual(wf.availableMaternityActions('antenatal'), ['antenatal_visit', 'admit_labour', 'close']);
  assert.deepEqual(wf.availableMaternityActions('in_labour'), ['labour_progress', 'record_delivery', 'close']);
  assert.deepEqual(wf.availableMaternityActions('postnatal'), ['postnatal_check', 'discharge']);
  assert.deepEqual(wf.availableMaternityActions('closed'), []);
});

test('registration: derives EDD, refuses duplicates, male patients, bad para and missing dates', async () => {
  reset();
  const r = await maternity.registerPregnancy(auth, { patientId: PATIENT, lmpDate: '2026-03-01', gravida: 2, para: 1 }, NOW);
  assert.deepEqual([r.antenatalNumber, r.eddDate, r.gestationalAge], ['ANC-2026-00002', '2026-12-06', { weeks: 37, days: 2 }]);
  assert.equal(state.audits[0].action, 'maternity.register');
  reset({}, {}); state.openPregnancy = true;
  await assert.rejects(maternity.registerPregnancy(auth, { patientId: PATIENT, lmpDate: '2026-03-01', gravida: 2, para: 1 }, NOW), (e) => e.statusCode === 409);
  reset(); state.sex = 'male';
  await assert.rejects(maternity.registerPregnancy(auth, { patientId: PATIENT, lmpDate: '2026-03-01', gravida: 1, para: 0 }, NOW), (e) => e.statusCode === 400);
  reset();
  for (const bad of [{ gravida: 1, para: 1, lmpDate: '2026-03-01' }, { gravida: 1, para: 0 }, { gravida: 1, para: 0, lmpDate: '2027-01-01' }, { gravida: 1, para: 0, lmpDate: '2025-10-01' }, { gravida: 1, para: 0, lmpDate: '2026-03-01', highRisk: true }]) {
    await assert.rejects(maternity.registerPregnancy(auth, { patientId: PATIENT, ...bad }, NOW), (e) => e.statusCode === 400, JSON.stringify(bad));
  }
});

test('antenatal visit flags hypertension and marks the pregnancy high risk', async () => {
  reset();
  const r = await maternity.actOnPregnancy(auth, PREG, 'antenatal_visit', { systolic: 150, diastolic: 95, fetalHeartRate: 140 }, NOW);
  assert.match(r.newAlerts[0], /hypertension/);
  const update = state.sql.find((s) => /UPDATE hms\.antenatal_records SET blood_pressure/.test(s.text));
  assert.equal(update.values[11], true, 'high_risk set');
  await assert.rejects(maternity.actOnPregnancy(auth, PREG, 'antenatal_visit', { systolic: 150 }, NOW), (e) => e.statusCode === 400);
});

test('labour: admission alerts preterm, dilation cannot go down, abnormal FHR flagged', async () => {
  reset('antenatal');
  state.preg.lmp_date = '2026-05-01'; state.preg.edd_date = null;
  const admit = await maternity.actOnPregnancy(auth, PREG, 'admit_labour', { onsetType: 'spontaneous', cervicalDilationCm: 3 }, NOW);
  assert.equal(admit.stage, 'in_labour');
  assert.ok(admit.newAlerts.some((a) => /Preterm/.test(a)));
  reset('in_labour'); state.dilation = '6';
  await assert.rejects(maternity.actOnPregnancy(auth, PREG, 'labour_progress', { cervicalDilationCm: 5, fetalHeartRate: 140 }, NOW), (e) => e.statusCode === 400 && /cannot go down/.test(e.message));
  const p = await maternity.actOnPregnancy(auth, PREG, 'labour_progress', { cervicalDilationCm: 8, fetalHeartRate: 100, liquor: 'meconium' }, NOW);
  assert.equal(p.newAlerts.length, 2);
});

test('delivery creates the delivery and each newborn, flags PPH and low Apgar, moves to postnatal', async () => {
  reset('in_labour');
  const r = await maternity.actOnPregnancy(auth, PREG, 'record_delivery', { deliveryAt: '2026-11-17T09:00:00.000Z', deliveryMode: 'spontaneous_vaginal', estimatedBloodLossMl: 650,
    placentaComplete: true, maternalCondition: 'stable', newborns: [{ sexAtBirth: 'female', birthWeightG: 3100, apgar1: 8, apgar5: 9 }, { sexAtBirth: 'male', birthWeightG: 2300, apgar1: 5, apgar5: 6 }] }, NOW);
  assert.equal(r.stage, 'postnatal');
  assert.equal(r.postpartumHaemorrhage, true);
  assert.equal(r.paraAdded, true); // 28 weeks or more; twins count once
  assert.equal(state.paraAdded, true);
  assert.deepEqual(r.newbornIds, ['nb-1', 'nb-2']);
  assert.ok(r.newAlerts.some((a) => /Newborn 2: Apgar/.test(a)) && r.newAlerts.some((a) => /haemorrhage/.test(a)));
  reset('in_labour');
  await assert.rejects(maternity.actOnPregnancy(auth, PREG, 'record_delivery', { deliveryAt: '2026-11-17T09:00:00.000Z', deliveryMode: 'spontaneous_vaginal', estimatedBloodLossMl: 200, placentaComplete: true, maternalCondition: 'ok', newborns: [] }, NOW), (e) => e.statusCode === 400);
  await assert.rejects(maternity.actOnPregnancy(auth, PREG, 'record_delivery', { deliveryAt: '2026-11-18T09:00:00.000Z', deliveryMode: 'spontaneous_vaginal', estimatedBloodLossMl: 200, placentaComplete: true, maternalCondition: 'ok', newborns: [{ sexAtBirth: 'female', birthWeightG: 3000, apgar1: 9, apgar5: 10 }] }, NOW), (e) => e.statusCode === 400 && /future/.test(e.message));
});

test('every maternity form refuses a blood pressure with systolic not above diastolic', async () => {
  for (const [stage, action] of [['antenatal', 'admit_labour'], ['antenatal', 'antenatal_visit'], ['in_labour', 'labour_progress'], ['postnatal', 'postnatal_check']]) {
    reset(stage);
    await assert.rejects(maternity.actOnPregnancy(auth, PREG, action, { systolic: 50, diastolic: 146 }, NOW), (e) => e.statusCode === 400 && /50\/146 is not possible/.test(e.message));
    await assert.rejects(maternity.actOnPregnancy(auth, PREG, action, { diastolic: 80 }, NOW), (e) => e.statusCode === 400 && /both blood pressure/.test(e.message));
  }
});

test('a very unlikely birth weight needs a confirm step (note 99)', async () => {
  reset('in_labour');
  const body = { deliveryAt: '2026-11-17T09:00:00.000Z', deliveryMode: 'spontaneous_vaginal', estimatedBloodLossMl: 200, placentaComplete: true, maternalCondition: 'Stable', newborns: [{ sexAtBirth: 'female', birthWeightG: 555, apgar1: 8, apgar5: 9 }] };
  await assert.rejects(maternity.actOnPregnancy(auth, PREG, 'record_delivery', body, NOW), (e) => e.statusCode === 400 && /Check the weight: Baby 1: 555 g at \d+ weeks is very unlikely/.test(e.message));
  reset('in_labour');
  const saved = await maternity.actOnPregnancy(auth, PREG, 'record_delivery', { ...body, confirmUnlikely: true }, NOW);
  assert.ok(saved.newAlerts.some((a) => /Extremely low birth weight/.test(a)));
});

test('labour and delivery are refused before 20 weeks (note 78)', async () => {
  reset('antenatal'); state.preg.lmp_date = new Date(NOW.valueOf() - 4 * 7 * 86_400_000).toISOString().slice(0, 10); state.preg.edd_date = null;
  await assert.rejects(maternity.actOnPregnancy(auth, PREG, 'admit_labour', { onsetType: 'spontaneous' }, NOW), (e) => e.statusCode === 400 && /cannot be labour/.test(e.message));
});

test('postnatal check and discharge rules', async () => {
  reset('postnatal');
  const check = await maternity.actOnPregnancy(auth, PREG, 'postnatal_check', { bleedingStatus: 'heavy', temperature: 38.5 }, NOW);
  assert.equal(check.postpartumDay, 2);
  assert.equal(check.newAlerts.length, 2);
  await assert.rejects(maternity.actOnPregnancy(auth, PREG, 'discharge', { dischargeCriteria: 'stable', followUpPlan: 'clinic day 7', dangerSignsEducation: false }, NOW), (e) => e.statusCode === 400);
  reset('postnatal'); state.postnatal = false;
  await assert.rejects(maternity.actOnPregnancy(auth, PREG, 'discharge', { dischargeCriteria: 'stable', followUpPlan: 'clinic day 7', dangerSignsEducation: true }, NOW), (e) => e.statusCode === 400 && /postnatal check/.test(e.message));
  reset('postnatal');
  const d = await maternity.actOnPregnancy(auth, PREG, 'discharge', { dischargeCriteria: 'stable', followUpPlan: 'clinic day 7', dangerSignsEducation: true }, NOW);
  assert.equal(d.stage, 'closed');
});

test('out-of-order steps, concurrency and permissions', async () => {
  reset('antenatal');
  await assert.rejects(maternity.actOnPregnancy(auth, PREG, 'record_delivery', {}, NOW), (e) => e.statusCode === 409);
  await assert.rejects(maternity.actOnPregnancy(auth, PREG, 'close', { reason: 'other' }, NOW), (e) => e.statusCode === 400);
  const closed = await maternity.actOnPregnancy(auth, PREG, 'close', { reason: 'miscarriage', details: 'TEST- at 10 weeks' }, NOW);
  assert.equal(closed.stage, 'closed');
  const req = (body) => ({ headers: new Headers(), nextUrl: new URL('http://localhost/x'), text: async () => JSON.stringify(body ?? {}) });
  for (const [action, stage, code, body] of [['antenatal_visit', 'antenatal', 'antenatal.update', {}], ['admit_labour', 'antenatal', 'labor.create', { onsetType: 'induced' }],
    ['postnatal_check', 'postnatal', 'postpartum.create', { bleedingStatus: 'normal' }]]) {
    reset(stage);
    assert.equal((await maternity.pregnancyActionHandler(req(body), { pregnancyId: PREG, action })).status, 200, action);
    assert.deepEqual(state.permissions, [code], action);
  }
  assert.equal((await maternity.pregnancyActionHandler(req({}), { pregnancyId: PREG, action: 'induce' })).status, 404);
});
