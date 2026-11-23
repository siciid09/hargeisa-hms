// Care-plan work queue tests (no database): filter SQL, tenant scoping, validation and the
// permission the API requires.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/care-plan-queue.test.mjs
import assert from 'node:assert/strict';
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
        id: 'p1', patient_id: 'pt1', patient_name: 'TEST-E2E Patient', patient_mrn: 'MRN-1', encounter_id: null,
        title: 'Falls prevention', description: null, status: 'active', intent: 'nursing', starts_at: null, ends_at: null,
        review_due_at: new Date('2026-11-10T09:00:00Z'), review_state: 'overdue', owner_staff_id: null, owner_name: null, author_name: 'A B',
        goal_count: '3', open_goal_count: '2', created_at: new Date('2026-11-01T00:00:00Z'), updated_at: new Date('2026-11-02T00:00:00Z'), total_count: '41',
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
const queue = await import('../src/modules/care-plans/care-plan-queue.ts');

test('organization scoping is always the first condition', () => {
  const { where, values } = queue.buildCarePlanQueueWhere(ORG, { page: 1, limit: 20 });
  assert.equal(where, 'p.organization_id = $1');
  assert.deepEqual(values, [ORG]);
});

test('open, review windows, owner and search build parameterised conditions', () => {
  const { where, values } = queue.buildCarePlanQueueWhere(ORG, {
    status: 'open', review: 'overdue', ownerStaffId: 'b0000000-0000-4000-8000-000000000001', q: "O'Brien", page: 1, limit: 20,
  });
  assert.match(where, /cp\.status = ANY\(\$2::text\[\]\)/);
  assert.match(where, /cp\.review_due_at < now\(\) AND cp\.status IN \('draft','active'\)/);
  assert.match(where, /cp\.owner_staff_id = \$3/);
  assert.match(where, /btrim\(\$4::text, '% '\)/, 'patient search uses the shared every-word rule');
  assert.match(where, /coalesce\(p\.medical_record_number, ''\) ILIKE '%'/);
  assert.deepEqual(values, [ORG, ['draft', 'active'], 'b0000000-0000-4000-8000-000000000001', "%O'Brien%"]);
  assert.doesNotMatch(where, /O'Brien/, 'user input never reaches the SQL text');
});

test('due-this-week and no-review windows only consider open plans', () => {
  assert.match(queue.buildCarePlanQueueWhere(ORG, { review: 'due_week', page: 1, limit: 20 }).where, /interval '7 days' AND cp\.status IN \('draft','active'\)/);
  assert.match(queue.buildCarePlanQueueWhere(ORG, { review: 'none', page: 1, limit: 20 }).where, /cp\.review_due_at IS NULL AND cp\.status IN/);
});

test('list maps rows, counts and pagination', async () => {
  calls.length = 0;
  const result = await queue.listCarePlanQueue(ORG, { status: 'active', page: '2', limit: '20' });
  assert.equal(result.data[0].reviewState, 'overdue');
  assert.equal(result.data[0].reviewDueAt, '2026-11-10T09:00:00.000Z');
  assert.equal(result.data[0].goalCount, 3);
  assert.equal(result.data[0].openGoalCount, 2);
  assert.deepEqual(result.meta, { total: 41, page: 2, limit: 20, totalPages: 3 });
  const { text, values } = calls[0];
  assert.deepEqual(values.slice(-2), [20, 20], 'limit and offset are the last parameters');
  assert.match(text, /LIMIT \$3 OFFSET \$4/);
  assert.match(text, /LEFT JOIN hms\.staff os ON os\.id = cp\.owner_staff_id AND os\.organization_id = p\.organization_id/);
});

test('invalid filters are rejected', async () => {
  for (const filters of [{ status: 'deleted' }, { review: 'soon' }, { ownerStaffId: 'x' }, { limit: '500' }, { organizationId: ORG }]) {
    await assert.rejects(queue.listCarePlanQueue(ORG, filters), (error) => error.statusCode === 400, JSON.stringify(filters));
  }
});

test('the API requires care_plans.read', async () => {
  permissions.length = 0;
  const response = await queue.carePlanQueueHandler({ nextUrl: new URL('http://localhost/api/v1/care-plans?status=open') });
  assert.equal(response.status, 200);
  assert.deepEqual(permissions, ['care_plans.read']);
});
