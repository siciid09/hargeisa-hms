// Patient-transfer work queue tests (no database): tenant scoping, filter SQL, validation,
// API permission, and that the workspace's next-step buttons mirror the server state machine.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/patient-transfer-queue.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const calls = [];
const permissions = [];
mock.module(sourceUrl('src/lib/database.ts'), {
  namedExports: {
    query: async (text, values) => {
      calls.push({ text, values });
      return { rows: [{
        id: 't1', transfer_number: 'TRF-1', transfer_type: 'internal', priority: 'urgent', status: 'departed', reason: 'TEST-',
        clinical_summary: null, transport_requirements: null, patient_id: 'p1', encounter_id: 'e1', admission_id: 'a1',
        facility_id: 'f1', to_facility_id: null, requested_at: new Date('2026-11-17T08:00:00Z'), accepted_at: null, departed_at: null,
        arrived_at: null, completed_at: null, cancelled_at: null, cancellation_reason: null, external_destination_name: null,
        patient_mrn: 'MRN-1', patient_name: 'TEST-E2E Patient', from_facility_name: 'Main', to_facility_name: null,
        from_department_name: 'Medical', to_department_name: 'Surgical', from_bed_label: 'Ward A · 1', to_bed_label: 'Ward B · 4',
        requested_by_name: 'A B', total_count: '1',
      }] };
    },
    transaction: async (fn) => fn({}),
  },
});
mock.module(sourceUrl('src/lib/authorization.ts'), {
  namedExports: {
    requirePermission: async (_req, code) => { permissions.push(code); return { userId: 'u', organizationId: ORG }; },
    requireAnyPermission: async () => ({ userId: 'u', organizationId: ORG }),
  },
});
const queue = await import('../src/modules/patient-transfers/patient-transfer-queue.ts');

test('tenant scoping comes from the transfer facility and is always first', () => {
  const { where, values } = queue.buildTransferQueueWhere(ORG, { page: 1, limit: 20 });
  assert.equal(where, 'f.organization_id = $1');
  assert.deepEqual(values, [ORG]);
});

test('open, facility, department, priority and search filters are parameterised', () => {
  const facility = 'f0000000-0000-4000-8000-000000000001';
  const department = 'd0000000-0000-4000-8000-000000000001';
  const { where, values } = queue.buildTransferQueueWhere(ORG, { status: 'open', facilityId: facility, toDepartmentId: department, priority: 'urgent', q: "x' OR 1=1", page: 1, limit: 20 });
  assert.match(where, /pt\.status = ANY\(\$2::text\[\]\)/);
  assert.match(where, /\(pt\.facility_id = \$3 OR pt\.to_facility_id = \$3\)/);
  assert.match(where, /pt\.to_department_id = \$4/);
  assert.match(where, /pt\.priority = \$5/);
  assert.doesNotMatch(where, /1=1/);
  assert.deepEqual(values, [ORG, ['requested', 'accepted', 'departed', 'arrived'], facility, department, 'urgent', "%x' OR 1=1%"]);
});

test('list joins patients within the same organization and maps names', async () => {
  calls.length = 0;
  const result = await queue.listTransferQueue(ORG, { status: 'open' });
  assert.match(calls[0].text, /JOIN hms\.patients p ON p\.id = pt\.patient_id AND p\.organization_id = f\.organization_id/);
  assert.equal(result.data[0].toBedLabel, 'Ward B · 4');
  assert.equal(result.data[0].toFacilityName, 'Main', 'same-facility transfer shows the source facility');
  assert.equal(result.data[0].requestedAt, '2026-11-17T08:00:00.000Z');
  assert.deepEqual(result.meta, { total: 1, page: 1, limit: 20, totalPages: 1 });
});

test('invalid filters are rejected', async () => {
  for (const filters of [{ status: 'lost' }, { facilityId: 'x' }, { limit: '0' }, { organizationId: ORG }]) {
    await assert.rejects(queue.listTransferQueue(ORG, filters), (error) => error.statusCode === 400, JSON.stringify(filters));
  }
});

test('the API requires patient_transfers.read', async () => {
  permissions.length = 0;
  const response = await queue.transferQueueHandler({ nextUrl: new URL('http://localhost/api/v1/patient-transfers?status=open') });
  assert.equal(response.status, 200);
  assert.deepEqual(permissions, ['patient_transfers.read']);
});

test('workspace next steps mirror the server state machine', async () => {
  const service = await readFile('src/modules/patient-transfers/patient-transfer.service.ts', 'utf8');
  const workspace = await readFile('src/components/modules/patient-transfers-workspace.tsx', 'utf8');
  for (const from of ['requested', 'accepted', 'departed', 'arrived']) {
    const server = service.match(new RegExp(`${from}: \\[([^\\]]*)\\]`))[1].match(/'([a-z_]+)'/g).map((s) => s.slice(1, -1));
    const ui = workspace.match(new RegExp(`${from}: \\[(.*?)\\],\\n`))[1].match(/status: '([a-z_]+)'/g).map((s) => s.slice(9, -1));
    assert.deepEqual(ui, server, from);
  }
});
