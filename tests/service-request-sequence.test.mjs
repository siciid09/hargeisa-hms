import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const repository = readFileSync('src/modules/service-requests/service-request.repository.ts', 'utf8');
const service = readFileSync('src/modules/service-requests/service-request.service.ts', 'utf8');
const schema = readFileSync('tests/artifacts/hms-reference-2026-10-01-schema.sql', 'utf8');
const sequenceAllocator = repository
  .split('export async function nextServiceRequestNumber')[1]
  .split('export async function createServiceRequest')[0];

// Note 111 (owner 2026-12-07): numbers are unique for the whole hospital, not per facility.
const orgNumber = readFileSync('src/lib/org-number.ts', 'utf8');
test('service-request numbers come from one hospital-wide counter', () => {
  assert.ok(sequenceAllocator.includes("organizationId, 'SERVICE_REQUEST', 'SR-')"));
  assert.ok(sequenceAllocator.includes('nextOrganizationNumber('));
  assert.ok(orgNumber.includes('s.facility_id IS NULL AND s.sequence_key = $2'));
  assert.ok(orgNumber.includes('pg_advisory_xact_lock'));
  // The first hospital-wide counter starts after every facility counter, so no number repeats.
  assert.ok(orgNumber.includes('max(next_value) FROM hms.number_sequences WHERE organization_id = $1::uuid AND sequence_key = $2 AND facility_id IS NOT NULL'));
  assert.ok(schema.includes('ADD CONSTRAINT number_sequences_organization_id_facility_id_sequence_key_key UNIQUE (organization_id, facility_id, sequence_key)'));
});

test('service-request creation allocates its number using the validated organization and facility', () => {
  assert.match(service, /repository\.nextServiceRequestNumber\(\s*organizationId,\s*data\.facilityId\s*\)/);
});
