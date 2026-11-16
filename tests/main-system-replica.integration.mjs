import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const projectRef = 'kncrcyvzyqyzgcsdaoeh';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = new URL('./fixtures/main-system-replica.sql', import.meta.url);
const inventoryMigrationPath = new URL('../database/migrations/20260925_pharmacy_inventory.sql', import.meta.url);
const laboratoryMigrationPath = new URL('../database/migrations/20260926_laboratory_workflow.sql', import.meta.url);

test('source-derived main-system replica coexists with Pharmacy Inventory and Laboratory migrations', async (t) => {
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString, 'Set TEST_DATABASE_URL to the disposable test project.');
  assert.equal(process.env.TEST_DATABASE_ALLOW_RESET, '1', 'Set TEST_DATABASE_ALLOW_RESET=1 to authorize resetting only hms in the disposable test project.');
  const url = new URL(connectionString);
  const assertRoute = () => {
    assert.equal(url.hostname, 'aws-1-eu-west-1.pooler.supabase.com');
    assert.equal(decodeURIComponent(url.username), `postgres.${projectRef}`);
    assert.equal(url.pathname, '/postgres');
  };
  assertRoute();
  const caPath = process.env.TEST_DATABASE_SSL_CA || process.env.PRODUCTION_DB_CA_FILE;
  assert.ok(caPath, 'Provide the trusted PostgreSQL CA in TEST_DATABASE_SSL_CA.');
  const ca = await readFile(caPath, 'utf8');
  assert.ok(ca.includes('-----BEGIN CERTIFICATE-----'), 'The configured PostgreSQL CA file is not a PEM certificate.');
  const directUrl = new URL(url.href);
  for (const key of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'ssl']) directUrl.searchParams.delete(key);
  const ssl = { ca, rejectUnauthorized: true, servername: url.hostname };

  const client = new Client({ connectionString: directUrl.href, ssl, connectionTimeoutMillis: 15000 });
  const fixture = await readFile(fixturePath, 'utf8');
  const inventoryMigration = await readFile(inventoryMigrationPath, 'utf8');
  const laboratoryMigration = await readFile(laboratoryMigrationPath, 'utf8');
  let identityVerified = false;
  const query = async (sql, params) => {
    assertRoute();
    assert.equal(identityVerified, true, 'Database identity must be verified before every test query.');
    return client.query(sql, params);
  };
  const capture = async () => {
    const counts = await query(`SELECT
      (SELECT count(*)::int FROM hms.organizations) organizations,
      (SELECT count(*)::int FROM hms.facilities) facilities,
      (SELECT count(*)::int FROM hms.departments) departments,
      (SELECT count(*)::int FROM hms.staff) staff,
      (SELECT count(*)::int FROM hms.patients) patients,
      (SELECT count(*)::int FROM hms.encounters) encounters,
      (SELECT count(*)::int FROM hms.appointments) appointments,
      (SELECT count(*)::int FROM hms.service_requests) service_requests,
      (SELECT count(*)::int FROM hms.clinical_notes) clinical_notes,
      (SELECT count(*)::int FROM hms.admissions) admissions,
      (SELECT count(*)::int FROM hms.discharges) discharges,
      (SELECT count(*)::int FROM hms.medications) medications,
      (SELECT count(*)::int FROM hms.medication_requests) medication_requests,
      (SELECT count(*)::int FROM hms.medication_dispenses) medication_dispenses,
      (SELECT count(*)::int FROM hms.inventory_items) inventory_items,
      (SELECT count(*)::int FROM hms.inventory_locations) inventory_locations,
      (SELECT count(*)::int FROM hms.inventory_batches) inventory_batches,
      (SELECT count(*)::int FROM hms.stock_balances) stock_balances,
      (SELECT count(*)::int FROM hms.stock_transactions) stock_transactions,
      (SELECT count(*)::int FROM hms.stock_requisitions) stock_requisitions,
      (SELECT count(*)::int FROM hms.stock_requisition_items) stock_requisition_items,
      (SELECT count(*)::int FROM hms.lab_test_catalog) catalog_tests,
      (SELECT count(*)::int FROM hms.lab_orders) lab_orders,
      (SELECT count(*)::int FROM hms.specimens) specimens,
      (SELECT count(*)::int FROM hms.lab_results) lab_results,
      (SELECT count(*)::int FROM hms.lab_result_items) lab_result_items,
      (SELECT count(*)::int FROM hms.audit_logs) audit_logs`);
    return counts.rows[0];
  };
  const objectInventory = async () => {
    const tables = await query(`SELECT tablename AS name FROM pg_tables WHERE schemaname='hms' ORDER BY 1`);
    const columns = await query(`SELECT table_name AS table,column_name AS name,data_type,udt_name,is_nullable,column_default FROM information_schema.columns WHERE table_schema='hms' ORDER BY 1,ordinal_position`);
    const constraints = await query(`SELECT t.relname AS table,c.conname AS name,c.contype AS type,pg_get_constraintdef(c.oid) AS definition,c.convalidated AS validated FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='hms' ORDER BY 1,2`);
    const indexes = await query(`SELECT tablename AS table,indexname AS name,indexdef AS definition FROM pg_indexes WHERE schemaname='hms' ORDER BY 1,2`);
    const triggers = await query(`SELECT c.relname AS table,t.tgname AS name,pg_get_triggerdef(t.oid) AS definition,p.proname AS function FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid WHERE n.nspname='hms' AND NOT t.tgisinternal ORDER BY 1,2`);
    const functions = await query(`SELECT p.proname AS name,pg_get_function_identity_arguments(p.oid) AS arguments,pg_get_function_result(p.oid) AS result FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='hms' ORDER BY 1,2`);
    const types = await query(`SELECT t.typname AS name,t.typtype AS kind,e.enumlabel AS enum_label FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace LEFT JOIN pg_enum e ON e.enumtypid=t.oid WHERE n.nspname='hms' AND t.typtype IN ('e','d','c') ORDER BY 1,e.enumsortorder`);
    const rls = await query(`SELECT c.relname AS table,c.relrowsecurity AS enabled,c.relforcerowsecurity AS forced,p.polname AS policy,pg_get_expr(p.polqual,p.polrelid) AS using_expression,pg_get_expr(p.polwithcheck,p.polrelid) AS check_expression FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_policy p ON p.polrelid=c.oid WHERE n.nspname='hms' AND c.relkind='r' ORDER BY 1,4`);
    return { tables: tables.rows, columns: columns.rows, constraints: constraints.rows, indexes: indexes.rows, triggers: triggers.rows, functions: functions.rows, types: types.rows, rlsPolicies: rls.rows };
  };

  const migrationRun = {};
  try {
    await client.connect();
    assertRoute();
    const identity = await client.query(`SELECT current_database() AS database,current_user AS role,version() AS server_version`);
    assert.equal(identity.rows[0].database, 'postgres');
    assert.equal(identity.rows[0].role, 'postgres');
    identityVerified = true;
    t.diagnostic(`Verified disposable route ${projectRef}, database postgres, role postgres, ${identity.rows[0].server_version.split(',')[0]}.`);

    // The allowed reset is constrained to hms. Supabase-managed schemas remain untouched.
    await query('DROP SCHEMA IF EXISTS hms CASCADE');
    await query(fixture);
    const baseline = await capture();
    assert.deepEqual(baseline, {
      organizations: 2, facilities: 2, departments: 2, staff: 11, patients: 2,
      encounters: 2, appointments: 2, service_requests: 3, clinical_notes: 1,
      admissions: 1, discharges: 1, medications: 2, medication_requests: 1,
      medication_dispenses: 1, inventory_items: 2, inventory_locations: 2,
      inventory_batches: 2, stock_balances: 2, stock_transactions: 2,
      stock_requisitions: 1, stock_requisition_items: 1, catalog_tests: 4,
      lab_orders: 3, specimens: 3, lab_results: 3, lab_result_items: 6, audit_logs: 1,
    });
    const relationalBaseline = await query(`SELECT
      (SELECT count(*)::int FROM hms.facilities f JOIN hms.organizations o ON o.id=f.organization_id) facility_orgs,
      (SELECT count(*)::int FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id) department_facilities,
      (SELECT count(*)::int FROM hms.encounters e JOIN hms.patients p ON p.id=e.patient_id JOIN hms.facilities f ON f.id=e.facility_id AND f.organization_id=p.organization_id) encounters_consistent,
      (SELECT count(*)::int FROM hms.service_requests sr JOIN hms.patients p ON p.id=sr.patient_id JOIN hms.facilities f ON f.id=sr.facility_id AND f.organization_id=p.organization_id) service_requests_consistent,
      (SELECT count(*)::int FROM hms.appointments a JOIN hms.patients p ON p.id=a.patient_id JOIN hms.facilities f ON f.id=a.facility_id AND f.organization_id=p.organization_id) appointments_consistent,
      (SELECT count(*)::int FROM hms.admissions a JOIN hms.encounters e ON e.id=a.encounter_id AND e.patient_id=a.patient_id) admissions_consistent,
      (SELECT count(*)::int FROM hms.medication_requests r JOIN hms.medications m ON m.id=r.medication_id JOIN hms.patients p ON p.id=r.patient_id AND p.organization_id=m.organization_id) medication_requests_consistent,
      (SELECT count(*)::int FROM hms.stock_balances b JOIN hms.inventory_items i ON i.id=b.item_id JOIN hms.inventory_locations l ON l.id=b.inventory_location_id JOIN hms.facilities f ON f.id=l.facility_id AND f.organization_id=i.organization_id) stock_balances_consistent,
      (SELECT count(*)::int FROM hms.lab_results r JOIN hms.lab_orders o ON o.id=r.lab_order_id JOIN hms.patients p ON p.id=r.patient_id AND p.organization_id=(SELECT organization_id FROM hms.patients WHERE id=o.patient_id)) legacy_lab_relationships`);
    assert.deepEqual(relationalBaseline.rows[0], { facility_orgs: 2, department_facilities: 2, encounters_consistent: 2, service_requests_consistent: 3, appointments_consistent: 2, admissions_consistent: 1, medication_requests_consistent: 1, stock_balances_consistent: 2, legacy_lab_relationships: 3 });
    const roles = await query(`SELECT count(DISTINCT o.id)::int AS organizations,count(*)::int AS assigned_users
      FROM hms.user_roles ur JOIN hms.roles r ON r.id=ur.role_id JOIN hms.app_users u ON u.id=ur.user_id
      JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=r.organization_id JOIN hms.organizations o ON o.id=r.organization_id`);
    assert.deepEqual(roles.rows[0], { organizations: 2, assigned_users: 11 });
    const preMigration = await objectInventory();

    migrationRun.inventoryStartedAt = new Date().toISOString();
    const inventoryStarted = Date.now();
    await query(inventoryMigration);
    migrationRun.inventoryElapsedMs = Date.now() - inventoryStarted;
    migrationRun.inventoryCompletedAt = new Date().toISOString();
    const afterInventory = await capture();
    assert.deepEqual(afterInventory, baseline);
    const inventoryPermissionState = await query(`SELECT count(*)::int AS permissions FROM hms.permissions WHERE code LIKE 'inventory_%' OR code LIKE 'stock_%'`);
    assert.ok(inventoryPermissionState.rows[0].permissions >= 20);
    const adminGrantCount = await query(`SELECT count(*)::int AS grants FROM hms.role_permissions rp JOIN hms.roles r ON r.id=rp.role_id WHERE r.code='admin' AND r.organization_id='a0000000-0000-4000-8000-000000000001'`);
    assert.ok(adminGrantCount.rows[0].grants > 0);
    const preLaboratory = await objectInventory();

    migrationRun.laboratoryStartedAt = new Date().toISOString();
    const laboratoryStarted = Date.now();
    await query(laboratoryMigration);
    migrationRun.laboratoryElapsedMs = Date.now() - laboratoryStarted;
    migrationRun.laboratoryCompletedAt = new Date().toISOString();
    const after = await capture();
    assert.deepEqual({ ...after, lab_orders: baseline.lab_orders, specimens: baseline.specimens, lab_results: baseline.lab_results, lab_result_items: baseline.lab_result_items }, baseline);
    assert.equal(after.organizations, baseline.organizations);
    assert.equal(after.patients, baseline.patients);
    assert.equal(after.catalog_tests, baseline.catalog_tests);
    const afterLaboratory = await objectInventory();

    const mapped = await query(`SELECT lo.id, p.organization_id, oi.test_id, oi.legacy_test_id_snapshot, oi.test_code_snapshot, oi.test_name_snapshot,
      lr.id AS result_id, lr.lab_order_item_id, cat.code AS result_test_code
      FROM hms.lab_orders lo JOIN hms.patients p ON p.id=lo.patient_id
      JOIN hms.lab_order_items oi ON oi.lab_order_id=lo.id
      LEFT JOIN hms.lab_results lr ON lr.lab_order_id=lo.id
      LEFT JOIN hms.lab_order_items result_item ON result_item.id=lr.lab_order_item_id AND result_item.lab_order_id=lr.lab_order_id
      LEFT JOIN hms.lab_test_catalog cat ON cat.id=result_item.test_id
      ORDER BY lo.id`);
    assert.equal(mapped.rows.length, 3);
    const nullLegacy = mapped.rows.find(row => row.legacy_test_id_snapshot === null);
    assert.equal(nullLegacy.test_code_snapshot, 'LEGACY-UNSPECIFIED');
    const orgACBC = mapped.rows.find(row => row.organization_id === 'a0000000-0000-4000-8000-000000000001');
    assert.equal(orgACBC.result_test_code, 'CBC-A-SYN');
    const orgBCBC = mapped.rows.find(row => row.organization_id === 'a0000000-0000-4000-8000-000000000002' && row.result_test_code === 'CBC-P14-001');
    assert.ok(orgBCBC, 'The result is joined through its order item to the CBC catalog test.');

    const invalidConstraints = await query(`SELECT count(*)::int AS invalid FROM pg_constraint WHERE connamespace='hms'::regnamespace AND NOT convalidated`);
    assert.equal(invalidConstraints.rows[0].invalid, 0);
    const permissionChanges = await query(`SELECT code FROM hms.permissions WHERE code=ANY(ARRAY[
      'lab_orders.submit','specimens.process','specimens.reject','lab_results.verify','lab_results.correct','lab_results.critical_notify'
    ]::text[]) ORDER BY code`);
    assert.deepEqual(permissionChanges.rows.map(row => row.code), ['lab_orders.submit','lab_results.correct','lab_results.critical_notify','lab_results.verify','specimens.process','specimens.reject'].sort());
    const labRoleGrants = await query(`SELECT count(*)::int AS grants FROM hms.role_permissions rp JOIN hms.permissions p ON p.id=rp.permission_id
      WHERE p.code=ANY(ARRAY['lab_orders.submit','specimens.process','specimens.reject','lab_results.verify','lab_results.correct','lab_results.critical_notify']::text[])`);
    assert.equal(labRoleGrants.rows[0].grants, 0);

    const afterSignature = JSON.stringify(afterLaboratory);
    const beforeRerunCounts = await capture();
    migrationRun.rerunStartedAt = new Date().toISOString();
    await query(laboratoryMigration);
    migrationRun.rerunElapsedMs = Date.now() - Date.parse(migrationRun.rerunStartedAt);
    migrationRun.rerunCompletedAt = new Date().toISOString();
    assert.deepEqual(await capture(), beforeRerunCounts);
    assert.equal(JSON.stringify(await objectInventory()), afterSignature, 'Migration rerun should not add duplicate or changed hms objects.');

    // Fail a second migration attempt after its DDL has begun; PostgreSQL must
    // roll the transactional changes back. Preserve the exact authorized SQL.
    migrationRun.rollbackStartedAt = new Date().toISOString();
    const forcedFailure = laboratoryMigration.replace(/COMMIT;\s*$/i, 'SELECT 1 / 0;\nCOMMIT;');
    await assert.rejects(query(forcedFailure), /division by zero/i);
    await query('ROLLBACK');
    migrationRun.rollbackCompletedAt = new Date().toISOString();
    assert.deepEqual(await capture(), beforeRerunCounts);
    assert.equal(JSON.stringify(await objectInventory()), afterSignature);

    const resultChain = await query(`SELECT count(*)::int AS linked FROM hms.lab_results lr
      JOIN hms.lab_orders lo ON (lo.id,lo.patient_id)=(lr.lab_order_id,lr.patient_id)
      JOIN hms.lab_order_items oi ON (oi.id,oi.lab_order_id)=(lr.lab_order_item_id,lr.lab_order_id)
      JOIN hms.lab_test_catalog c ON c.id=oi.test_id AND c.organization_id=(SELECT organization_id FROM hms.patients WHERE id=lr.patient_id)`);
    assert.equal(resultChain.rows[0].linked, 2, 'Two catalog-backed results join Organization→Patient→Order→Order Item→Test.');
    const crossOrgTest = await query(`INSERT INTO hms.lab_test_catalog(organization_id,code,name) VALUES('a0000000-0000-4000-8000-000000000001','CROSS-SYN','Cross-tenant synthetic test') RETURNING id`);
    await assert.rejects(query(`INSERT INTO hms.lab_order_items(lab_order_id,test_id,test_code_snapshot,test_name_snapshot,status)
      VALUES('b1000000-0000-4000-8000-000000000002',$1,'CROSS-SYN','Cross tenant','draft')`, [crossOrgTest.rows[0].id]), /different organization/i);
    await query('DELETE FROM hms.lab_test_catalog WHERE id=$1', [crossOrgTest.rows[0].id]);

    const finalObjects = await objectInventory();
    const difference = (before, current, key) => {
      const oldSet = new Set(before[key].map(item => `${item.table ?? ''}:${item.name ?? ''}`));
      const newSet = new Set(current[key].map(item => `${item.table ?? ''}:${item.name ?? ''}`));
      return { added: [...newSet].filter(value => !oldSet.has(value)).sort(), removed: [...oldSet].filter(value => !newSet.has(value)).sort() };
    };
    const report = {
      generatedAt: new Date().toISOString(),
      environment: { projectRef, hostname: url.hostname, username: decodeURIComponent(url.username), database: identity.rows[0].database, role: identity.rows[0].role, serverVersion: identity.rows[0].server_version },
      sourceLimits: 'There is no complete authoritative base schema in the repository. This source-derived fixture covers core organization/patient/encounter/request, appointments, notes, admissions/discharges, medication, inventory, RBAC, audit and Laboratory contracts; 88 hms table names are referenced by the app and many unrelated modules remain absent. No production schema or rows were read.',
      fixtureBaselineCounts: baseline,
      preMigrationCounts: baseline,
      afterInventoryMigrationCounts: afterInventory,
      afterLaboratoryMigrationCounts: after,
      baselineRelationshipCounts: relationalBaseline.rows[0],
      syntheticRoleMembership: roles.rows[0],
      migrationRun,
      migrationObjectsAdded: {
        tables: difference(preLaboratory, afterLaboratory, 'tables').added,
        columns: difference(preLaboratory, afterLaboratory, 'columns').added,
        constraints: difference(preLaboratory, afterLaboratory, 'constraints').added,
        indexes: difference(preLaboratory, afterLaboratory, 'indexes').added,
        triggers: difference(preLaboratory, afterLaboratory, 'triggers').added,
        functions: difference(preLaboratory, afterLaboratory, 'functions').added,
        types: difference(preLaboratory, afterLaboratory, 'types').added,
        rlsPolicies: difference(preLaboratory, afterLaboratory, 'rlsPolicies').added,
      },
      inventoryPermissionCount: inventoryPermissionState.rows[0].permissions,
      adminInventoryGrants: adminGrantCount.rows[0].grants,
      laboratoryPermissionCodes: permissionChanges.rows.map(row => row.code),
      laboratoryRoleGrantCount: labRoleGrants.rows[0].grants,
      finalDatabaseObjects: finalObjects,
      workflowLimits: 'Full Laboratory service and workflow coverage is exercised by tests/laboratory-application.integration.mjs; authenticated HTTP/JWT and RLS are not tested by this database-owner connection.',
      status: 'PASS for this focused synthetic schema; PARTIAL for a complete main-system replica because canonical base DDL is unavailable.',
    };
    const reportsDir = path.join(root, 'tests', 'reports');
    await mkdir(reportsDir, { recursive: true });
    await writeFile(path.join(reportsDir, 'main-system-replica-result.json'), `${JSON.stringify(report, null, 2)}\n`);
    const md = [
      '# Source-derived main-system replica and Laboratory migration report', '',
      `Generated: ${report.generatedAt}`, '',
      `**Test route:** ${projectRef} / ${identity.rows[0].database} / role ${identity.rows[0].role} / ${identity.rows[0].server_version.split(',')[0]}.`,
      '**Scope:** only the disposable test project was changed; Supabase-managed schemas were left intact.', '',
      '## Replica limits', '', report.sourceLimits, '',
      '## Synthetic baseline and counts', '', 'All records are synthetic; no real patient data was copied.', '',
      '| Table | Before migrations | After Laboratory migration |', '|---|---:|---:|',
      ...Object.keys(baseline).map(key => `| ${key} | ${baseline[key]} | ${after[key]} |`), '',
      '## Migration execution', '',
      `Inventory migration: ${migrationRun.inventoryStartedAt} to ${migrationRun.inventoryCompletedAt} (${migrationRun.inventoryElapsedMs} ms).`,
      `Laboratory migration: ${migrationRun.laboratoryStartedAt} to ${migrationRun.laboratoryCompletedAt} (${migrationRun.laboratoryElapsedMs} ms).`,
      `Laboratory rerun: PASS; ${migrationRun.rerunElapsedMs} ms. Forced transactional failure/rollback: PASS.`, '',
      `Laboratory permission metadata: ${permissionChanges.rows.map(row => row.code).join(', ')}. Role grants from the Laboratory migration: ${labRoleGrants.rows[0].grants}.`, '',
      '## Catalog-test identity', '',
      `Catalog-backed results in the verified organization→patient→order→order-item→catalog chain: ${resultChain.rows[0].linked}.`,
      'Cross-organization catalog test attachment to a Test Hospital B order: rejected by the migration trigger.',
      'A result’s test identity is its persisted `lab_order_item_id`, whose `test_id` references the catalog. This chain is unambiguous once the order item is selected; the system cannot independently infer a caller’s clinical intent if a client deliberately selects another valid item from the same multi-test order.', '',
      '## Test database object snapshots', '',
      `Before any reset, [main-system-schema-comparison.json](./main-system-schema-comparison.json) records current test catalog details and table-source coverage. This run captured ${preMigration.tables.length} fixture tables before Laboratory and ${afterLaboratory.tables.length} tables after it.`,
      `hms RLS policies after migration: ${afterLaboratory.rlsPolicies.filter(row => row.policy).length}; hms enums/domains/composite types: ${afterLaboratory.types.length}; database functions: ${afterLaboratory.functions.length}; triggers: ${afterLaboratory.triggers.length}.`, '',
      'Authenticated HTTP/JWT tests and RLS under a real user session are not included because this test only had project database credentials and did not create synthetic Supabase Auth users.', '',
      'Full machine-readable catalog, changed object lists, and counts: [main-system-replica-result.json](./main-system-replica-result.json).', '',
      '**Status:** PASS for this focused synthetic schema and migrations; PARTIAL for a full main-system replica. This is a test result, not production readiness.', '',
    ].join('\n');
    await writeFile(path.join(reportsDir, 'main-system-replica-result.md'), md);
    t.diagnostic(`Replica baseline ${Object.keys(baseline).length} counts, inventory+Laboratory migrations, migration rerun, rollback, and catalog/test tenant guard passed.`);
  } finally {
    await client.end().catch(() => {});
  }
});
