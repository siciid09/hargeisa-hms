// Billable clinical work list (no database): covers exactly the source types the charge
// validator accepts, keeps each type's eligibility status rule, is organization-scoped and
// leaves out work that already has an active charge.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/billing-sources.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const PATIENT = 'd0000000-0000-4000-8000-000000000001';
const calls = [];
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: {
  query: async (text, values) => { calls.push({ text, values }); return { rows: [{ source_type: 'lab_order_item', source_id: 'x', encounter_id: 'e', label: 'Lab · CBC', occurred_at: new Date('2026-11-17T10:00:00Z') }] }; },
  transaction: async (fn) => fn({}) } });
const mod = await import('../src/modules/billing/billing-sources.ts');

test('covers exactly the source types the charge validator accepts', async () => {
  const service = await readFile('src/modules/billing/billing.service.ts', 'utf8');
  const body = service.slice(service.indexOf('async function sourceBelongs'), service.indexOf("const sql = queries[sourceType]"));
  const accepted = [...body.matchAll(/^\s{4}([a-z_]+): `/gm)].map((m) => m[1]).sort();
  assert.deepEqual([...mod.BILLABLE_SOURCE_TYPES].sort(), accepted);
  assert.deepEqual(Object.keys(mod.SOURCE_SQL).sort(), accepted);
});

test('each type keeps the validator status rule', () => {
  const rules = { encounter: "e.status = 'completed'", admission: "a.status IN ('admitted', 'discharged')", procedure: "pr.status = 'completed'", service_request: "sr.status = 'completed'",
    pharmacy_dispense: "md.status = 'completed'", lab_order_item: "lo.status IN ('completed', 'verified', 'final')", imaging_study: "ir.status = 'verified'", appointment: "e.status = 'completed'" };
  for (const [type, rule] of Object.entries(rules)) assert.ok(mod.SOURCE_SQL[type].includes(rule), `${type}: ${rule}`);
});

test('organization-scoped, filtered by patient/visit, excludes already-charged work', async () => {
  calls.length = 0;
  const rows = await mod.listBillableSources(ORG, { patientId: PATIENT });
  assert.deepEqual(calls[0].values, [ORG, PATIENT, null]);
  assert.match(calls[0].text, /NOT EXISTS \(SELECT 1 FROM hms\.encounter_charges ec WHERE ec\.organization_id = \$1 AND ec\.source_type = s\.source_type AND ec\.source_id = s\.source_id AND ec\.status <> 'reversed'\)/);
  for (const sql of Object.values(mod.SOURCE_SQL)) assert.match(sql, /organization_id = \$1/);
  assert.deepEqual(rows[0], { sourceType: 'lab_order_item', sourceId: 'x', encounterId: 'e', label: 'Lab · CBC', occurredAt: '2026-11-17T10:00:00.000Z' });
  await assert.rejects(mod.listBillableSources(ORG, {}), (e) => e.statusCode === 400);
  await assert.rejects(mod.listBillableSources(ORG, { patientId: PATIENT, extra: '1' }), (e) => e.statusCode === 400);
});

// Found against the real database: lab_orders has no organization_id, so charging a lab test
// failed with 500 'column lo.organization_id does not exist' (validator and list both).
// Tables without an organization_id column (verified against the live schema 2026-11-18); they
// must be scoped through a parent (patient, facility, order) instead.
const NO_ORGANIZATION_COLUMN = ['lab_orders', 'lab_order_items', 'medication_dispenses', 'procedures', 'admissions', 'encounters', 'appointments'];

test('no query reads organization_id from a table that does not have it', async () => {
  const service = await readFile('src/modules/billing/billing.service.ts', 'utf8');
  const texts = [...Object.values(mod.SOURCE_SQL), service.slice(service.indexOf('async function sourceBelongs'), service.indexOf('const sql = queries[sourceType]'))];
  const problems = [];
  for (const sql of texts) {
    const aliases = Object.fromEntries([...sql.matchAll(/hms\.([a-z_]+)\s+(?:AS\s+)?([a-z]{1,3})(?=[\s,)])/g)].map((m) => [m[2], m[1]]));
    for (const m of sql.matchAll(/(?<![a-z_])([a-z]{1,3})\.organization_id/g)) {
      if (NO_ORGANIZATION_COLUMN.includes(aliases[m[1]])) problems.push(`${m[1]}.organization_id on hms.${aliases[m[1]]}`);
    }
  }
  assert.deepEqual([...new Set(problems)], []);
});

// Found in the browser walkthrough: every charge recorded from the Billing form without a
// description override failed ('Charge description is required'), because the form sends ''.
test('a blank charge description falls back to the service name', async () => {
  const svc = await import('../src/modules/billing/billing.service.ts');
  assert.equal(svc.chargeDescription('', 'Consultation'), 'Consultation');
  assert.equal(svc.chargeDescription('   ', 'Consultation'), 'Consultation');
  assert.equal(svc.chargeDescription(undefined, 'Consultation'), 'Consultation');
  assert.equal(svc.chargeDescription('Night visit', 'Consultation'), 'Night visit');
});
