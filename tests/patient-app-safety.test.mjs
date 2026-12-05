// Patient app plan, Step 1 (2026-12-05): what a patient may see of their own record.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const sourceUrl = (relative) => pathToFileURL(path.join(root, relative)).href;
const PATIENT_A = 'a0000000-0000-4000-8000-00000000000a';
const ORG = 'b0000000-0000-4000-8000-00000000000b';
const queries = [];

mock.module(sourceUrl('src/lib/database.ts'), {
  namedExports: {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (/FROM hms\.patients p WHERE p\.id = \$1/.test(sql)) return { rows: params[0] === PATIENT_A ? [{ id: PATIENT_A, first_name: 'TEST-A' }] : [] };
      return { rows: [] };
    },
    transaction: async () => { throw new Error('not used'); },
  },
});

const repo = await import('../src/modules/patient-health/patient-health.repository.ts');

test('every query is for the linked patient only, names its columns and hides internal data', async () => {
  queries.length = 0;
  const overview = await repo.getPatientHealthOverview(PATIENT_A, ORG);
  assert.equal(overview.patient.id, PATIENT_A);
  assert.ok(queries.length >= 9);
  for (const { sql, params } of queries) {
    assert.equal(params[0], PATIENT_A, 'first parameter is the linked patient');
    assert.doesNotMatch(sql, /SELECT\s+\w*\.?\*|,\s*\w+\.\*/, 'no SELECT *');
    assert.doesNotMatch(sql.replace(/t\.metadata->>'patientAppSensitive'/g, ''), /\bmetadata\b/, 'no metadata (only the sensitive mark is read)');
  }
  assert.deepEqual(overview.clinicalNotes, [], 'doctors’ notes are not shared in version 1');
});

test('lab results: verified, not cancelled, not critical, not marked sensitive', async () => {
  queries.length = 0;
  await repo.getPatientHealthOverview(PATIENT_A, ORG);
  const lab = queries.find((q) => /FROM hms\.lab_results lr/.test(q.sql)).sql;
  for (const rule of [/lr\.verified_at IS NOT NULL/, /lr\.cancelled_at IS NULL/, /result_status IN \('final', 'amended', 'corrected'\)/, /critical_result, false\) = false/, /patientAppSensitive'\)::boolean, false\) = false/]) assert.match(lab, rule);
});

test('another patient’s ID returns nothing', async () => {
  const other = await repo.getPatientHealthOverview('c0000000-0000-4000-8000-00000000000c', ORG);
  assert.equal(other.patient, null);
  assert.deepEqual(other.labResults, []);
});

test('the login reaches a record only through an active self link', async () => {
  queries.length = 0;
  await repo.findPatientForAuthUser('d0000000-0000-4000-8000-00000000000d');
  const { sql } = queries[0];
  assert.match(sql, /patient_user_links pul ON pul\.user_id = au\.id AND pul\.active = true AND pul\.relationship_type = 'self'/);
  assert.match(sql, /au\.status = 'active'/);
});

test('profile: patient from the link, never from account settings; the app cannot change the hospital record', async () => {
  const service = await readFile(path.join(root, 'src/modules/profile/profile.service.ts'), 'utf8');
  assert.doesNotMatch(service, /pickString\(accountMetadata, 'patientId'/);
  assert.match(service, /findPatientForAuthUser\(authUser\.id\)/);
  assert.doesNotMatch(service, /updatePatientProfile\(/);
  const health = await readFile(path.join(root, 'src/app/api/v1/patients/me/health/route.ts'), 'utf8');
  assert.match(health, /findPatientForAuthUser\(authUserId\)/);
  assert.doesNotMatch(health, /searchParams|patientId=/, 'the app cannot choose the patient');
});
