// Owner feedback 2026-11-18 (A5): reference numbers and patient names opened their record only
// in some places. RecordLink knows where each record opens; list pages accept ?open=<id> and
// load that exact row through a new `id` list filter.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/record-links.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (p) => pathToFileURL(path.resolve(process.cwd(), p)).href;
mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query: async () => ({ rows: [] }), transaction: async (fn) => fn({}) } });
mock.module(sourceUrl('src/lib/authorization.ts'), { namedExports: { requirePermission: async () => ({}), requireAnyPermission: async () => ({}) } });

const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const ID = 'b2000000-0000-4000-8000-0000000000b2';

test('recordHref: every record kind opens a real page', async () => {
  const { recordHref } = await import('../src/lib/record-href.ts');
  assert.equal(recordHref('patient', ID), `/patients/${ID}`);
  assert.equal(recordHref('admission', ID), `/admissions/${ID}`);
  assert.equal(recordHref('encounter', ID, { patientId: 'p1' }), '/clinical/p1');
  assert.equal(recordHref('encounter', ID), null, 'an encounter without its patient has nowhere to open');
  assert.equal(recordHref('incident', ID), `/incidents?open=${ID}`);
  assert.equal(recordHref('transfer', ID), `/patient-transfers?open=${ID}`);
  assert.equal(recordHref('invoice', ID), `/billing?open=${ID}`);
  // 2026-11-23: surgery requests/sessions, transport requests/trips and payments (receipt) open too.
  assert.equal(recordHref('surgery', ID), `/surgery?open=${ID}`);
  assert.equal(recordHref('transport', ID), `/transport?open=${ID}`);
  assert.equal(recordHref('payment', ID), `/billing/receipts/${ID}`);
  assert.equal(recordHref('lab-order', ID), `/laboratory?open=${ID}`);
  assert.equal(recordHref('prescription', ID), `/pharmacy?open=${ID}`);
  assert.equal(recordHref('patient', ''), null);
  const pages = (await import('node:fs')).readdirSync('src/app/(hospital)');
  for (const kind of ['patient', 'admission', 'incident', 'referral', 'transfer', 'procedure', 'pregnancy', 'care-plan', 'handover', 'prescription', 'lab-order', 'invoice', 'staff', 'clinical']) {
    const segment = recordHref(kind, ID).split(/[/?]/)[1];
    assert.ok(pages.includes(segment), `${kind} -> /${segment} must exist`);
  }
});

test('list endpoints accept an id filter so a deep link loads that exact row', async () => {
  const cases = [
    ['src/modules/patient-transfers/patient-transfer-queue.ts', 'buildTransferQueueWhere', 'transferQueueSchema', 'pt.id'],
    ['src/modules/procedures/procedure-queue.ts', 'buildProcedureQueueWhere', 'procedureQueueSchema', 'pr.id'],
    ['src/modules/care-plans/care-plan-queue.ts', 'buildCarePlanQueueWhere', 'carePlanQueueSchema', 'cp.id'],
  ];
  for (const [file, builder, schema, column] of cases) {
    const m = await import(`../${file}`);
    const filters = m[schema].parse({ id: ID });
    const { where, values } = m[builder](ORG, filters);
    assert.match(where, new RegExp(`${column.replace('.', '\\.')} = \\$2`), file);
    assert.deepEqual(values.slice(0, 2), [ORG, ID]);
    assert.throws(() => m[schema].parse({ id: 'not-a-uuid' }), undefined, `${file} rejects a bad id`);
  }
  const inbox = await import('../src/modules/clinical-handovers/clinical-handover-inbox.ts');
  const { where } = inbox.buildHandoverInboxWhere(ORG, null, inbox.handoverInboxSchema.parse({ box: 'all', id: ID }));
  assert.match(where, /ch\.id = \$2/);
  const referral = await import('../src/modules/referrals/referral.validation.ts');
  assert.equal(referral.referralSearchSchema.parse({ id: ID }).id, ID);
  assert.match(await readFile('src/modules/referrals/referral.repository.ts', 'utf8'), /if \(options\.id\) \{\s+addCondition\(\s+`r\.id = \$INDEX`/);
});

test('screens link names and numbers to their records, and accept ?open=', async () => {
  const read = (f) => readFile(`src/components/modules/${f}`, 'utf8');
  const linked = {
    'admission-detail.tsx': ['kind="patient" id={admission.patientId}', 'kind="encounter"', 'kind="transfer"'],
    'admissions-workspace.tsx': ['kind="patient" id={row.patientId}'],
    'nursing/nursing-workspace.tsx': ['kind="admission"', 'kind="patient" id={selectedId}'],
    'icu/icu-workspace.tsx': ['kind="admission"'], 'emergency-triage-workspace.tsx': ['kind="admission"'],
    'care-plans-workspace.tsx': ['kind="patient"'], 'clinical-handovers-workspace.tsx': ['kind="patient"'], 'incidents-workspace.tsx': ['kind="patient"'],
    'referrals-workspace.tsx': ['kind="patient"'], 'procedures-workspace.tsx': ['kind="patient"'], 'patient-transfers-workspace.tsx': ['kind="patient"'],
    'maternity-workspace.tsx': ['kind="patient"'], 'surgery-workspace.tsx': ['kind="patient"'], 'radiology/radiology-workspace.tsx': ['kind="patient"'], 'queue-board.tsx': ['kind="patient"'],
  };
  for (const [file, needles] of Object.entries(linked)) { const t = await read(file); for (const n of needles) assert.ok(t.includes(n), `${file}: ${n}`); }
  for (const file of ['incidents-workspace.tsx', 'referrals-workspace.tsx', 'patient-transfers-workspace.tsx', 'procedures-workspace.tsx', 'care-plans-workspace.tsx', 'clinical-handovers-workspace.tsx', 'maternity-workspace.tsx', 'pharmacy-workspace.tsx', 'billing/billing-workspace.tsx']) {
    assert.match(await read(file), /useOpenFromUrl\(/, file);
  }
  assert.match(await read('laboratory-workspace.tsx'), /params\.get\('open'\)/);
});
