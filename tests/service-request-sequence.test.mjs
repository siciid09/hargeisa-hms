import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const repository = readFileSync('src/modules/service-requests/service-request.repository.ts', 'utf8');
const service = readFileSync('src/modules/service-requests/service-request.service.ts', 'utf8');
const schema = readFileSync('tests/artifacts/hms-reference-2026-10-01-schema.sql', 'utf8');
const sequenceAllocator = repository
  .split('export async function nextServiceRequestNumber')[1]
  .split('export async function createServiceRequest')[0];

test('service-request sequence initializes and increments by organization, facility, and key', () => {
  assert.match(sequenceAllocator, /const sequenceKey\s*=\s*'SERVICE_REQUEST'/);
  assert.match(sequenceAllocator, /INSERT INTO hms\.number_sequences\s*\([\s\S]*?organization_id,[\s\S]*?facility_id,[\s\S]*?sequence_key,[\s\S]*?prefix,[\s\S]*?next_value,[\s\S]*?padding,[\s\S]*?reset_period[\s\S]*?\)/);
  assert.match(sequenceAllocator, /VALUES\s*\(\$1,\s*\$2,\s*\$3,\s*'SR-',\s*2,\s*6,\s*'never'\)/);
  assert.match(sequenceAllocator, /ON CONFLICT\s*\(organization_id,\s*facility_id,\s*sequence_key\)\s*DO UPDATE SET\s*next_value\s*=\s*hms\.number_sequences\.next_value\s*\+\s*1/);
  assert.match(sequenceAllocator, /next_value\s*-\s*1\s+AS value/);
  assert.match(sequenceAllocator, /organizationId,[\s\S]*facilityId,[\s\S]*sequenceKey/);
  assert.doesNotMatch(sequenceAllocator, /UPDATE hms\.number_sequences\s+SET/i);
  assert.match(schema, /ADD CONSTRAINT number_sequences_organization_id_facility_id_sequence_key_key UNIQUE \(organization_id, facility_id, sequence_key\)/);
});

test('service-request creation allocates its number using the validated organization and facility', () => {
  assert.match(service, /repository\.nextServiceRequestNumber\(\s*organizationId,\s*data\.facilityId\s*\)/);
});
