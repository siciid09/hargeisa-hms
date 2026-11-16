import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Client } from 'pg';
import { mainHmsDatabaseTestSkip } from './helpers/main-hms-db-opt-in.mjs';
import { REPORT_DEFINITIONS, parseReportFilters } from '../src/modules/reports/report-rules.mjs';
import { buildReportQuery } from '../src/modules/reports/report-query.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readEnv(file) {
  const values = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const row = line.trim();
    if (!row || row.startsWith('#')) continue;
    const split = row.indexOf('=');
    if (split > 0) values.set(row.slice(0, split).trim(), row.slice(split + 1).trim().replace(/^['"]|['"]$/g, ''));
  }
  return values;
}

test('Reports main-HMS preflight and all report queries (strict TLS, read-only)', {
  skip: mainHmsDatabaseTestSkip('REPORTS_DB_VERIFY'),
}, async () => {
  const env = readEnv(path.join(root, '.env.local'));
  const expectedRef = 'urcwaqwiqsoiomqovxrf';
  const supabaseUrl = new URL(env.get('SUPABASE_URL'));
  const url = new URL(env.get('DATABASE_URL'));
  assert.equal(supabaseUrl.hostname.split('.')[0], expectedRef, 'Supabase URL remains the main HMS project');
  assert.equal(decodeURIComponent(url.username), `postgres.${expectedRef}`, 'DATABASE_URL remains on the verified main HMS project');
  const caPath = path.join(root, '.local-certs', 'prod-ca-2021.crt');
  assert.ok(fs.existsSync(caPath), 'trusted database CA file is present');
  const ca = fs.readFileSync(caPath, 'utf8');
  assert.match(ca, /BEGIN CERTIFICATE/, 'trusted database CA is readable');

  const client = new Client({
    connectionString: url.href,
    ssl: { ca, rejectUnauthorized: true, servername: url.hostname },
    connectionTimeoutMillis: 15_000,
  });
  let transactionOpen = false;
  try {
    await client.connect();
    await client.query('BEGIN TRANSACTION READ ONLY');
    transactionOpen = true;
    const identity = await client.query(`SELECT current_database() AS db,current_user AS db_user,version() AS version,current_setting('transaction_read_only') AS read_only`);
    assert.equal(identity.rows[0].db, 'postgres');
    assert.equal(identity.rows[0].db_user, 'postgres');
    assert.match(identity.rows[0].version, /PostgreSQL 17/);
    assert.equal(identity.rows[0].read_only, 'on');

    const organizations = await client.query(`SELECT id::text,name FROM hms.organizations ORDER BY name`);
    assert.deepEqual(organizations.rows.map((row) => row.name), ['Hargeisa Group Hospital', 'Test Hospital', 'Test Hospital B']);
    const orgA = organizations.rows.find((row) => row.name === 'Hargeisa Group Hospital');
    const orgB = organizations.rows.find((row) => row.name === 'Test Hospital B');
    assert.ok(orgA && orgB);

    const reportTables = await client.query(`SELECT 'report_definitions' AS table_name,count(*)::int AS row_count FROM hms.report_definitions UNION ALL SELECT 'report_runs',count(*)::int FROM hms.report_runs ORDER BY table_name`);
    assert.deepEqual(reportTables.rows.map(({ table_name, row_count }) => [table_name, row_count]), [['report_definitions', 0], ['report_runs', 0]], 'pre-existing empty generic report storage remains unused');

    const rlsTables = [...new Set([
      'patients','appointments','admissions','bed_assignments','encounters','conditions','facilities','departments','wards','beds',
      'medication_requests','medication_dispenses','medication_administrations','lab_orders','specimens','lab_results',
      'imaging_orders','imaging_reports','nursing_tasks','nursing_assessments','observations','clinical_handovers',
      'invoices','payments','claims','expenses','purchase_orders','goods_receipts','goods_receipt_items','suppliers',
      'inventory_items','stock_balances','stock_transactions','inventory_locations','inventory_batches','stock_requisitions',
    ])];
    const rls = await client.query(`SELECT c.relname AS table_name,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms' AND c.relname=ANY($1::text[])`, [rlsTables]);
    assert.equal(rls.rows.length, rlsTables.length, 'all selected report source tables exist');
    assert.ok(rls.rows.every((row) => !row.relrowsecurity && !row.relforcerowsecurity), 'source table RLS remains disabled');

    // Compile and execute an aggregate count for every supported report in every organization.
    // Only aggregate counts and empty EXPLAIN plans are returned to this test process.
    for (const organization of organizations.rows) {
      for (const definition of REPORT_DEFINITIONS) {
        const filters = parseReportFilters(new URLSearchParams(), definition);
        const built = buildReportQuery(definition, organization.id, filters);
        assert.equal(built.values[0], organization.id);
        const count = await client.query(`SELECT count(*)::int AS row_count FROM (${built.sql}) report_rows`, built.values);
        assert.ok(Number.isInteger(count.rows[0].row_count), `${definition.category}.${definition.type} returns an aggregate count`);
        await client.query(`EXPLAIN (FORMAT JSON) ${built.sql} ORDER BY ${built.orderBy} LIMIT 25 OFFSET 0`, built.values);
      }
    }

    // A facility ID from another tenant is an explicit adversarial filter. The authenticated
    // organization remains bound separately and foreign-facility aggregates must be empty.
    const foreignFacility = await client.query(`SELECT id::text FROM hms.facilities WHERE organization_id=$1::uuid ORDER BY id LIMIT 1`, [orgB.id]);
    if (foreignFacility.rows[0]) {
      for (const [category, type] of [['appointments','activity'],['admissions','census'],['clinical','encounters'],['inventory','balances'],['inventory','movements'],['inventory','expiring']]) {
        const definition = REPORT_DEFINITIONS.find((item) => item.category === category && item.type === type);
        const filters = parseReportFilters(new URLSearchParams(`facilityId=${foreignFacility.rows[0].id}`), definition);
        const built = buildReportQuery(definition, orgA.id, filters);
        assert.equal(built.values[0], orgA.id, `${category}.${type} keeps the authenticated tenant first`);
        let result;
        try { result = await client.query(`SELECT count(*)::int AS row_count FROM (${built.sql}) report_rows`, built.values); }
        catch (error) { throw new Error(`${category}.${type} cross-organization filter query failed: ${error instanceof Error ? error.message : 'unknown database error'}`); }
        assert.equal(result.rows[0].row_count, 0, `${category}.${type} returns no cross-organization rows`);
      }
    }

    const roleRows = await client.query(`
      SELECT o.name AS organization,r.name AS role_name,
        md5(coalesce(string_agg(DISTINCT p.code,E'\\n' ORDER BY p.code),'')) AS fingerprint
      FROM hms.roles r LEFT JOIN hms.organizations o ON o.id=r.organization_id
      LEFT JOIN hms.role_permissions rp ON rp.role_id=r.id LEFT JOIN hms.permissions p ON p.id=rp.permission_id
      GROUP BY o.name,r.id,r.name ORDER BY o.name,r.name
    `);
    for (const [organization, roleCode, fingerprint] of [
      ['Hargeisa Group Hospital','Administrator','c4c34fb0a8e1610691a4ef3e3acfdc30'],
      ['Hargeisa Group Hospital','Billing Officer','c9eb62a72d12cec00b2227b1a8397633'],
      ['Hargeisa Group Hospital','Cashier','52795d1d0ba20f8ff8aeba0d61c353eb'],
      ['Hargeisa Group Hospital','Senior Doctor','7bf79c8f9a8fc0971047c12fb42664ec'],
      ['Hargeisa Group Hospital','Finance Manager','ad21158852e60ce4b96d21e66de13fd4'],
      ['Hargeisa Group Hospital','Laboratory Technician','3a2502080802023db0af74b195904ac7'],
      ['Hargeisa Group Hospital','Laboratory Verifier','d9b50522b1a9b779b64e40c9cfac1093'],
      ['Hargeisa Group Hospital','Nurse','40f8bd6869738e437628cb73aaf829eb'],
      ['Test Hospital B','Org B Administrator','fdc2246daad7e73e2e1f0ed34efe7595'],
    ]) {
      assert.equal(roleRows.rows.find((row) => row.organization === organization && row.role_name === roleCode)?.fingerprint, fingerprint, `${organization} ${roleCode} permissions remain unchanged`);
    }
    const assignments = await client.query(`SELECT count(*)::int AS count,md5(coalesce(string_agg(concat_ws(':',ur.id::text,ur.user_id::text,ur.role_id::text,coalesce(ur.facility_id::text,''),coalesce(ur.department_id::text,''),ur.active::text,coalesce(ur.starts_at::text,''),coalesce(ur.ends_at::text,'')),'|' ORDER BY ur.id),'')) AS fingerprint FROM hms.user_roles ur`);
    assert.equal(assignments.rows[0].count, 5);
    assert.equal(assignments.rows[0].fingerprint, 'dc01483285a4a7dac82a47a5ee853512', 'user-role assignments remain unchanged');
    await client.query('COMMIT');
    transactionOpen = false;
  } finally {
    if (transactionOpen) await client.query('ROLLBACK');
    await client.end();
  }
});
