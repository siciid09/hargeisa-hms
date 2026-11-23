// Service-request overview tests (no database): read-only, tenant-scoped filters,
// open/overdue/closed logic, owning-workspace links, permission and navigation.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/service-request-overview.test.mjs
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
      if (/GROUP BY 1/.test(text)) return { rows: [{ request_type: 'laboratory', open: '7', overdue: '3', closed_today: '1' }, { request_type: 'dental', open: '1', overdue: '0', closed_today: '0' }] };
      return { rows: [
        { id: 'r1', request_number: 'SR-1', request_type: 'Laboratory', service_name: 'CBC', status: 'active', priority: 'urgent', requested_at: new Date(Date.now() - 30 * 3600_000), patient_id: 'p1', is_closed: false, total_count: '2' },
        { id: 'r2', request_number: 'SR-2', request_type: 'imaging', service_name: 'CXR', status: 'completed', priority: null, requested_at: new Date(Date.now() - 2 * 3600_000), patient_id: 'p2', is_closed: true, total_count: '2' },
      ] };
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
const overview = await import('../src/modules/service-requests/service-request-overview.ts');

test('tenant scope is the request facility organization and always first', () => {
  const { where, values } = overview.buildOverviewWhere(ORG, { state: 'all', page: 1, limit: 25 });
  assert.equal(where, 'f.organization_id = $1');
  assert.deepEqual(values, [ORG]);
});

test('open / closed / overdue states and filters are parameterised', () => {
  const open = overview.buildOverviewWhere(ORG, { state: 'open', requestType: 'Laboratory', q: "x'); drop", page: 1, limit: 25 });
  assert.match(open.where, /NOT lower\(sr\.status\) = ANY\(ARRAY\['completed','cancelled'/);
  assert.match(open.where, /lower\(sr\.request_type\) = lower\(\$2\)/);
  assert.doesNotMatch(open.where, /drop/);
  assert.deepEqual(open.values, [ORG, 'Laboratory', "%x'); drop%"]);
  assert.match(overview.buildOverviewWhere(ORG, { state: 'overdue', page: 1, limit: 25 }).where, /requested_at < now\(\) - interval '24 hours'/);
  assert.match(overview.buildOverviewWhere(ORG, { state: 'closed', page: 1, limit: 25 }).where, /^f\.organization_id = \$1 AND lower\(sr\.status\) = ANY/);
});

test('rows get age, overdue flag and the owning department workspace', async () => {
  const result = await overview.getServiceRequestOverview(ORG, { state: 'all' });
  const [lab, imaging] = result.data;
  assert.equal(lab.overdue, true);
  assert.ok(lab.ageHours >= 29 && lab.ageHours <= 30);
  assert.deepEqual(lab.owningWorkspace, { label: 'Laboratory', href: '/laboratory' });
  assert.equal(imaging.overdue, false, 'closed requests are never overdue');
  assert.deepEqual(imaging.owningWorkspace, { label: 'Radiology', href: '/radiology' });
  assert.equal(result.summary.find((s) => s.requestType === 'dental').owningWorkspace, null);
  assert.deepEqual(result.meta, { total: 2, page: 1, limit: 25, totalPages: 1 });
});

test('the overview only reads: no INSERT/UPDATE/DELETE in the module', async () => {
  const source = await readFile('src/modules/service-requests/service-request-overview.ts', 'utf8');
  assert.doesNotMatch(source, /\b(INSERT INTO|UPDATE hms\.|DELETE FROM)\b/);
  for (const sql of calls.map((c) => c.text)) assert.match(sql.trim(), /^SELECT/);
});

test('invalid filters are rejected and the API requires service_requests.read', async () => {
  for (const filters of [{ state: 'stale' }, { limit: '500' }, { organizationId: ORG }]) {
    await assert.rejects(overview.getServiceRequestOverview(ORG, filters), (error) => error.statusCode === 400, JSON.stringify(filters));
  }
  permissions.length = 0;
  const response = await overview.serviceRequestOverviewHandler({ nextUrl: new URL('http://localhost/api/v1/service-requests/overview') });
  assert.equal(response.status, 200);
  assert.deepEqual(permissions, ['service_requests.read']);
});

test('sidebar has a Service Requests entry gated by service_requests.read', async () => {
  const nav = await readFile('src/components/shell/navigation-config.ts', 'utf8');
  assert.match(nav, /label: 'Service Requests', href: '\/service-requests', icon: 'clipboard', requiredPermissions: \['service_requests\.read'\]/);
  const page = await readFile('src/app/(hospital)/service-requests/page.tsx', 'utf8');
  assert.match(page, /ServiceRequestsOverview/);
});
