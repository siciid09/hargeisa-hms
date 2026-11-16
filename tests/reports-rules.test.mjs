import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REPORT_DEFINITIONS,
  csvCell,
  findReportDefinition,
  hasReportPermission,
  parseReportFilters,
  reportsForPermissionSet,
  toCsv,
} from '../src/modules/reports/report-rules.mjs';
import { buildReportQuery } from '../src/modules/reports/report-query.mjs';

const day = 86_400_000;
const orgA = '10000000-0000-4000-8000-000000000001';
const orgB = '20000000-0000-4000-8000-000000000002';
const sampleFilters = {
  from: '2026-09-01', to: '2026-09-29', status: 'reports-test-no-match',
  facilityId: orgB, departmentId: orgB, providerId: orgB, supplierId: orgB, payerId: orgB,
  paymentMethod: 'reports-test-no-match', modality: 'reports-test-no-match', search: 'REPORTS_TEST_NO_MATCH',
};

test('catalog definitions are unique and inaccessible categories stay hidden', () => {
  const keys = REPORT_DEFINITIONS.map((item) => `${item.category}.${item.type}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.length >= 30);
  assert.ok(reportsForPermissionSet(['patients.read']).some((item) => item.category === 'patients'));
  assert.ok(!reportsForPermissionSet(['patients.read']).some((item) => item.category === 'billing'));
  assert.ok(reportsForPermissionSet(['lab_orders.read', 'lab_results.read']).some((item) => item.type === 'turnaround'));
  assert.ok(!reportsForPermissionSet(['lab_orders.read']).some((item) => item.type === 'turnaround'));
  assert.equal(findReportDefinition('missing', 'report'), null);
  const billing = findReportDefinition('billing', 'invoices');
  assert.equal(hasReportPermission(billing, ['billing.reports.read']), true);
  assert.equal(hasReportPermission(billing, ['patients.read']), false);
  assert.equal(hasReportPermission(null, ['billing.reports.read']), false);
});

test('filters enforce supported keys, single values, valid dates, range, UUID and pagination', () => {
  const report = findReportDefinition('appointments', 'activity');
  assert.throws(() => parseReportFilters(new URLSearchParams('organizationId=' + orgB), report), /Unsupported report filter/);
  assert.throws(() => parseReportFilters(new URLSearchParams('status=booked&status=cancelled'), report), /only be supplied once/);
  assert.throws(() => parseReportFilters(new URLSearchParams('from=2026-02-30'), report), /real calendar dates/);
  assert.throws(() => parseReportFilters(new URLSearchParams('from=2025-09-28&to=2026-09-29'), report), /cannot exceed 366 days/);
  assert.throws(() => parseReportFilters(new URLSearchParams('from=2026-09-30&to=2026-09-29'), report), /must not be after/);
  assert.throws(() => parseReportFilters(new URLSearchParams('facilityId=not-a-uuid'), report), /valid identifier/);
  assert.throws(() => parseReportFilters(new URLSearchParams('limit=101'), report), /between 1 and 100/);
  assert.throws(() => parseReportFilters(new URLSearchParams('offset=50001'), report), /outside the supported range/);
  const result = parseReportFilters(new URLSearchParams(`facilityId=${orgB}`), report, { today: new Date('2026-09-29T12:00:00Z') });
  assert.deepEqual(result, { from: '2026-08-31', to: '2026-09-29', facilityId: orgB, limit: 25, offset: 0 });
});

test('date defaults are bounded and expiry reports look forward', () => {
  const today = new Date('2026-09-29T12:00:00Z');
  const patients = parseReportFilters(new URLSearchParams(), findReportDefinition('patients', 'registrations'), { today });
  assert.equal(patients.from, new Date(today.getTime() - 29 * day).toISOString().slice(0, 10));
  assert.equal(patients.to, '2026-09-29');
  const expiring = parseReportFilters(new URLSearchParams(), findReportDefinition('inventory', 'expiring'), { today });
  assert.equal(expiring.from, '2026-09-29');
  assert.equal(expiring.to, '2026-12-27');
});

test('every generated report query is parameterized and scoped to its authenticated organization', () => {
  for (const definition of REPORT_DEFINITIONS) {
    const filters = Object.fromEntries(definition.filters.flatMap((key) => sampleFilters[key] ? [[key, sampleFilters[key]]] : []));
    const query = buildReportQuery(definition, orgA, filters);
    assert.equal(query.values[0], orgA, `${definition.category}.${definition.type} binds organization first`);
    assert.match(query.sql, /\$1/, `${definition.category}.${definition.type} uses a bound tenant predicate`);
    assert.doesNotMatch(query.sql, /SELECT\s+\*/i, `${definition.category}.${definition.type} avoids SELECT *`);
    assert.equal(query.values.includes(orgB), definition.filters.some((key) => ['facilityId', 'departmentId', 'providerId', 'supplierId', 'payerId'].includes(key)));
    assert.equal(query.sql.includes('__REPORT_WHERE__'), false);
  }
});

test('report projections exclude direct contact, address, note and detailed result values', () => {
  const registrations = buildReportQuery(findReportDefinition('patients', 'registrations'), orgA, {}).sql;
  assert.match(registrations, /medical_record_number/);
  assert.doesNotMatch(registrations, /address|phone|email|date_of_birth|metadata/i);
  for (const key of [['clinical', 'conditions'], ['laboratory', 'results'], ['nursing', 'observations']]) {
    const sql = buildReportQuery(findReportDefinition(...key), orgA, {}).sql;
    assert.doesNotMatch(sql, /clinical_notes|result_value|value_numeric|value_text|note\b/i);
  }
});

test('financial reports aggregate decimal values in PostgreSQL without JS arithmetic', () => {
  for (const type of ['invoices', 'payments', 'outstanding']) {
    const sql = buildReportQuery(findReportDefinition('billing', type), orgA, {}).sql;
    assert.match(sql, /sum\(/i);
    assert.match(sql, /numeric\(18,2\)::text/i);
  }
});

test('status, date and foreign facility filters remain bound separately from the authenticated tenant', () => {
  const definition = findReportDefinition('appointments', 'activity');
  const built = buildReportQuery(definition, orgA, { from: '2026-09-01', to: '2026-09-29', status: 'cancelled', facilityId: orgB });
  assert.deepEqual(built.values, [orgA, '2026-09-01', '2026-09-29', 'cancelled', orgB]);
  assert.match(built.sql, /o\.id = \$1/);
  assert.match(built.sql, /a\.status = \$4/);
  assert.match(built.sql, /f\.id = \$5::uuid/);
});

test('CSV values are quoted and spreadsheet formula prefixes are neutralized', () => {
  assert.equal(csvCell('=SUM(A1:A2)'), "\"'=SUM(A1:A2)\"");
  assert.equal(csvCell('-12.50'), '"-12.50"');
  assert.equal(csvCell('hello,"world"'), '"hello,""world"""');
  assert.equal(toCsv([['name', 'Name']], [{ name: '=1+1' }]), '"Name"\r\n"\'=1+1"');
});
