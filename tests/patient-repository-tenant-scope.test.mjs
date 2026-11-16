import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

const organizationA = 'a1000000-0000-4000-8000-000000000001';
const organizationB = 'a1000000-0000-4000-8000-000000000002';
const patientId = 'a7000000-0000-4000-8000-000000000001';
const calls = [];

function sourceUrl(relativePath) {
  return pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
}

const patientRow = {
  id: patientId,
  organization_id: organizationA,
  medical_record_number: 'MRN-SYNTHETIC-TENANT-A',
};

mock.module(sourceUrl('src/lib/database.ts'), {
  namedExports: {
    query: async (text, values) => {
      calls.push({ text, values });
      if (text.includes('UPDATE hms.patients')) {
        return values.at(-1) === organizationA
          ? { rows: [patientRow], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      return values[1] === organizationA
        ? { rows: [patientRow], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    },
  },
});

const { PatientRepository } = await import('../src/modules/patients/patient.repository.ts');
const repository = new PatientRepository();

test('patient detail lookup binds the authenticated organization in its tenant predicate', async () => {
  calls.length = 0;

  assert.equal(await repository.findPatientById(patientId, organizationA), patientRow);
  assert.equal(await repository.findPatientById(patientId, organizationB), null);

  assert.equal(calls.length, 2);
  for (const { text, values } of calls) {
    assert.match(text, /WHERE\s+id\s*=\s*\$1\s+AND\s+organization_id\s*=\s*\$2/i);
    assert.deepEqual(values, [patientId, values[1]]);
  }
  assert.deepEqual(calls.map(({ values }) => values[1]), [organizationA, organizationB]);
});

test('patient update binds the organization in the UPDATE predicate and does not update another tenant', async () => {
  calls.length = 0;

  assert.equal(await repository.updatePatient(patientId, organizationA, { first_name: 'Synthetic A' }), patientRow);
  assert.equal(await repository.updatePatient(patientId, organizationB, { first_name: 'Synthetic B' }), null);

  assert.equal(calls.length, 2);
  for (const { text, values } of calls) {
    assert.match(text, /WHERE\s+id\s*=\s*\$2\s+AND\s+organization_id\s*=\s*\$3/i);
    assert.equal(values[1], patientId);
  }
  assert.deepEqual(calls.map(({ values }) => values[2]), [organizationA, organizationB]);
});
