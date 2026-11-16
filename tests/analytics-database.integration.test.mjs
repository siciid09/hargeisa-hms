import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Client } from 'pg';
import { mainHmsDatabaseTestSkip } from './helpers/main-hms-db-opt-in.mjs';
import { parseAnalyticsFilters } from '../src/modules/analytics/analytics-rules.mjs';
import { ANALYTICS_SOURCES, buildAnalyticsSourceQuery } from '../src/modules/analytics/analytics-query.mjs';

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

test('Analytics main-HMS database query verification (strict TLS, read-only)', { skip: mainHmsDatabaseTestSkip('ANALYTICS_DB_VERIFY') }, async () => {
  const env = readEnv(path.join(root, '.env.local'));
  const expectedRef = 'urcwaqwiqsoiomqovxrf';
  const supabaseUrl = new URL(env.get('SUPABASE_URL'));
  const databaseUrl = new URL(env.get('DATABASE_URL'));
  assert.equal(supabaseUrl.hostname.split('.')[0], expectedRef, 'Supabase URL is the existing main HMS project');
  assert.equal(decodeURIComponent(databaseUrl.username), `postgres.${expectedRef}`, 'DATABASE_URL remains on the existing main HMS project');
  const caPath = path.join(root, '.local-certs', 'prod-ca-2021.crt');
  assert.ok(fs.existsSync(caPath), 'trusted CA file exists');
  const ca = fs.readFileSync(caPath, 'utf8');
  assert.match(ca, /BEGIN CERTIFICATE/, 'trusted CA file is readable');

  const client = new Client({ connectionString: databaseUrl.href, ssl: { ca, rejectUnauthorized: true, servername: databaseUrl.hostname }, connectionTimeoutMillis: 15_000 });
  let open = false;
  try {
    await client.connect();
    await client.query('BEGIN TRANSACTION READ ONLY');
    open = true;
    const identity = await client.query(`SELECT current_database() AS db,current_user AS db_user,version() AS version,current_setting('transaction_read_only') AS read_only`);
    assert.equal(identity.rows[0].db, 'postgres');
    assert.equal(identity.rows[0].db_user, 'postgres');
    assert.match(identity.rows[0].version, /PostgreSQL 17/);
    assert.equal(identity.rows[0].read_only, 'on');

    const organizations = await client.query(`SELECT id::text,name,timezone FROM hms.organizations ORDER BY name`);
    assert.deepEqual(organizations.rows.map((row) => row.name), ['Hargeisa Group Hospital', 'Test Hospital', 'Test Hospital B']);
    const roleFingerprintSql = `
      SELECT o.name AS organization,r.name AS role,
        md5(coalesce(string_agg(DISTINCT p.code,E'\\n' ORDER BY p.code),'')) AS fingerprint
      FROM hms.roles r LEFT JOIN hms.organizations o ON o.id=r.organization_id
      LEFT JOIN hms.role_permissions rp ON rp.role_id=r.id LEFT JOIN hms.permissions p ON p.id=rp.permission_id
      GROUP BY o.name,r.id,r.name ORDER BY o.name,r.name
    `;
    const baselineRoles = await client.query(roleFingerprintSql);
    assert.ok(baselineRoles.rowCount > 0, 'role-permission preflight captured existing roles');
    const sourceTables = [...new Set(ANALYTICS_SOURCES.flatMap((source) => [...source.from.matchAll(/hms\.([a-z_]+)/g)].map((match) => match[1])))].sort();
    const rowCountSql = sourceTables.map((table) => `SELECT '${table}'::text AS table_name,count(*)::text AS row_count FROM hms.${table}`).join(' UNION ALL ');
    const baselineRows = await client.query(rowCountSql);

    const reportTables = await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='hms' AND table_name IN ('report_definitions','report_runs') ORDER BY table_name`);
    assert.deepEqual(reportTables.rows.map((row) => row.table_name), ['report_definitions', 'report_runs']);
    const reportCounts = await client.query(`SELECT 'report_definitions' AS table_name,count(*)::int AS count FROM hms.report_definitions UNION ALL SELECT 'report_runs',count(*)::int FROM hms.report_runs ORDER BY table_name`);
    assert.ok(reportCounts.rows.every((row) => row.count === 0));

    const analyticsObjects = await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='hms' AND table_name LIKE 'analytics_%'`);
    assert.equal(analyticsObjects.rowCount, 0, 'no analytics warehouse or snapshot tables were added');
    const analyticsPermissions = await client.query(`SELECT code FROM hms.permissions WHERE code LIKE 'analytics.%'`);
    assert.equal(analyticsPermissions.rowCount, 0, 'no Analytics permission catalog entries were added');

    const rls = await client.query(`SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms' AND c.relname=ANY($1::text[])`, [sourceTables]);
    assert.equal(rls.rowCount, sourceTables.length, 'all Analytics source relations exist');
    assert.ok(rls.rows.every((row) => !row.relrowsecurity && !row.relforcerowsecurity), 'Analytics source RLS remains disabled');

    const periodByOrg = new Map(organizations.rows.map((org) => [org.id, parseAnalyticsFilters(new URLSearchParams('range=custom&from=2026-08-31&to=2026-09-29'), { now: new Date('2026-09-29T12:00:00Z'), timeZone: org.timezone })]));
    for (const org of organizations.rows) {
      const period = periodByOrg.get(org.id);
      for (const source of ANALYTICS_SOURCES) {
        const built = buildAnalyticsSourceQuery(source.key, org.id, period);
        assert.equal(built.values[0], org.id);
        const result = await client.query(built.sql, built.values);
        assert.ok(result.rows.length >= 1, `${source.key} returns its bounded aggregate summary for ${org.name}`);
        assert.ok(result.rows.every((row) => ['summary', 'trend', 'status', 'breakdown', 'money'].includes(row.kind)));
      }
    }

    for (const [organization, roleName, fingerprint] of [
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
      const result = await client.query(`SELECT md5(coalesce(string_agg(DISTINCT p.code,E'\\n' ORDER BY p.code),'')) AS fingerprint FROM hms.roles r JOIN hms.organizations o ON o.id=r.organization_id LEFT JOIN hms.role_permissions rp ON rp.role_id=r.id LEFT JOIN hms.permissions p ON p.id=rp.permission_id WHERE o.name=$1 AND r.name=$2 GROUP BY r.id`, [organization, roleName]);
      assert.equal(result.rows[0]?.fingerprint, fingerprint, `${organization} ${roleName} permissions match the previously verified baseline`);
    }
    const assignment = await client.query(`SELECT count(*)::int AS count,md5(coalesce(string_agg(concat_ws(':',ur.id::text,ur.user_id::text,ur.role_id::text,coalesce(ur.facility_id::text,''),coalesce(ur.department_id::text,''),ur.active::text,coalesce(ur.starts_at::text,''),coalesce(ur.ends_at::text,'')),'|' ORDER BY ur.id),'')) AS fingerprint FROM hms.user_roles ur`);
    assert.equal(assignment.rows[0].count, 5);
    assert.equal(assignment.rows[0].fingerprint, 'dc01483285a4a7dac82a47a5ee853512');

    const finalRoles = await client.query(roleFingerprintSql);
    assert.deepEqual(finalRoles.rows, baselineRoles.rows, 'all three organizations role-permission fingerprints remain unchanged during read-only verification');
    const finalRows = await client.query(rowCountSql);
    assert.deepEqual(finalRows.rows, baselineRows.rows, 'all Analytics source-table row counts remain unchanged during read-only verification');

    await client.query('COMMIT');
    open = false;
  } finally {
    if (open) await client.query('ROLLBACK');
    await client.end();
  }
});
