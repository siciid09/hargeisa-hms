import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';

const projectRef = 'kncrcyvzyqyzgcsdaoeh';
const fixturePath = new URL('./fixtures/laboratory-baseline.sql', import.meta.url);
const migrationPath = new URL('../database/migrations/20260926_laboratory_workflow.sql', import.meta.url);

test('real PostgreSQL Laboratory migration, rollback, and integrity integration', async (t) => {
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString, 'Set TEST_DATABASE_URL to the disposable project connection string.');
  assert.equal(process.env.TEST_DATABASE_ALLOW_RESET, '1', 'Set TEST_DATABASE_ALLOW_RESET=1 to authorize rebuilding only the hms test schema.');

  const url = new URL(connectionString);
  assert.equal(url.hostname, 'aws-1-eu-west-1.pooler.supabase.com');
  assert.equal(decodeURIComponent(url.username), `postgres.${projectRef}`);
  assert.equal(url.pathname, '/postgres');

  const caPath = process.env.TEST_DATABASE_SSL_CA || process.env.PRODUCTION_DB_CA_FILE;
  assert.ok(caPath, 'Provide the trusted PostgreSQL CA in TEST_DATABASE_SSL_CA.');
  const ca = await readFile(caPath, 'utf8');
  assert.ok(ca.includes('-----BEGIN CERTIFICATE-----'), 'The configured PostgreSQL CA file is not a PEM certificate.');
  const directUrl = new URL(url.href);
  for (const key of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'ssl']) directUrl.searchParams.delete(key);
  const ssl = { ca, rejectUnauthorized: true, servername: url.hostname };

  const client = new Client({ connectionString: directUrl.href, ssl, connectionTimeoutMillis: 15000 });
  let identityVerified = false;
  const fixture = await readFile(fixturePath, 'utf8');
  const migration = await readFile(migrationPath, 'utf8');

  function assertRoutedToTestProject() {
    assert.equal(url.hostname, 'aws-1-eu-west-1.pooler.supabase.com');
    assert.equal(decodeURIComponent(url.username), `postgres.${projectRef}`);
    assert.equal(url.pathname, '/postgres');
  }

  async function query(sql, params) {
    assertRoutedToTestProject();
    assert.equal(identityVerified, true, 'Verify PostgreSQL project identity before queries.');
    return client.query(sql, params);
  }

  async function resetAndSeed(status = 'ordered') {
    await query('DROP SCHEMA IF EXISTS hms CASCADE');
    await query(fixture);
    if (status !== 'ordered') {
      await query("UPDATE hms.lab_orders SET status=$1 WHERE id='b1000000-0000-4000-8000-000000000002'", [status]);
    }
  }

  async function counts() {
    const result = await query(`SELECT
      (SELECT count(*)::int FROM hms.organizations) organizations,
      (SELECT count(*)::int FROM hms.patients) patients,
      (SELECT count(*)::int FROM hms.staff) staff,
      (SELECT count(*)::int FROM hms.lab_test_catalog) catalog_tests,
      (SELECT count(*)::int FROM hms.lab_orders) lab_orders,
      (SELECT count(*)::int FROM hms.specimens) specimens,
      (SELECT count(*)::int FROM hms.lab_results) lab_results,
      (SELECT count(*)::int FROM hms.lab_result_items) lab_result_items,
      (SELECT count(*)::int FROM hms.audit_logs) audit_logs`);
    const labOrderItemsExists = await query("SELECT to_regclass('hms.lab_order_items') IS NOT NULL AS exists");
    const labOrderItems = labOrderItemsExists.rows[0].exists
      ? (await query('SELECT count(*)::int AS count FROM hms.lab_order_items')).rows[0].count
      : 0;
    return { ...result.rows[0], lab_order_items: labOrderItems };
  }

  let restored = false;
  try {
    await client.connect();
    const identity = await client.query('SELECT current_database() AS database, current_user AS role, version() AS version');
    assertRoutedToTestProject();
    assert.equal(identity.rows[0].database, 'postgres');
    assert.equal(identity.rows[0].role, 'postgres');
    identityVerified = true;
    t.diagnostic(`Verified Supabase project route ${projectRef}; ${identity.rows[0].version.split(',')[0]}.`);

    await resetAndSeed();
    const before = await counts();
    assert.deepEqual(before, {
      organizations: 2, patients: 2, staff: 4, catalog_tests: 3,
      lab_orders: 2, specimens: 2, lab_results: 2, lab_order_items: 0,
      lab_result_items: 5, audit_logs: 0,
    });
    const orgABefore = await query(`SELECT count(*)::int AS count FROM hms.lab_orders lo
      JOIN hms.patients p ON p.id=lo.patient_id
      WHERE p.organization_id='a0000000-0000-4000-8000-000000000001'`);
    assert.equal(orgABefore.rows[0].count, 0);

    const started = Date.now();
    await query(migration);
    const migrationElapsedMs = Date.now() - started;
    const after = await counts();
    assert.deepEqual(after, {
      ...before, lab_order_items: 2,
    });

    const legacy = await query(`SELECT lo.id,lo.status,lo.test_id,oi.test_id item_test_id,
      oi.legacy_test_id_snapshot,oi.test_code_snapshot,oi.test_name_snapshot
      FROM hms.lab_orders lo JOIN hms.lab_order_items oi ON oi.lab_order_id=lo.id ORDER BY lo.id`);
    assert.deepEqual(legacy.rows.map((row) => [row.status, row.test_id, row.item_test_id, row.legacy_test_id_snapshot]), [
      ['completed', null, null, null],
      ['ordered', 'ab000000-0000-4000-8000-000000000001', 'ab000000-0000-4000-8000-000000000001', 'ab000000-0000-4000-8000-000000000001'],
    ]);
    assert.equal(legacy.rows[0].test_code_snapshot, 'LEGACY-UNSPECIFIED');
    assert.equal(legacy.rows[0].test_name_snapshot, 'Legacy laboratory test not recorded');
    assert.equal(legacy.rows[1].test_code_snapshot, 'CBC-P14-001');
    assert.equal(legacy.rows[1].test_name_snapshot, 'Complete Blood Count');

    const relationships = await query(`SELECT
      (SELECT count(*)::int FROM hms.lab_results lr JOIN hms.lab_order_items oi
        ON (oi.id,oi.lab_order_id)=(lr.lab_order_item_id,lr.lab_order_id)) result_items,
      (SELECT count(*)::int FROM hms.specimens s JOIN hms.lab_orders lo
        ON (lo.id,lo.patient_id)=(s.lab_order_id,s.patient_id)) specimen_orders,
      (SELECT count(*)::int FROM hms.lab_results lr JOIN hms.specimens s
        ON (s.id,s.lab_order_id)=(lr.specimen_id,lr.lab_order_id)) result_specimens`);
    assert.deepEqual(relationships.rows[0], { result_items: 2, specimen_orders: 2, result_specimens: 2 });

    const invalidStatusCases = [
      ["UPDATE hms.lab_orders SET status='invalid' WHERE id='b1000000-0000-4000-8000-000000000002'", 'invalid order status'],
      ["UPDATE hms.specimens SET status='invalid' WHERE id='b2000000-0000-4000-8000-000000000001'", 'invalid specimen status'],
      ["UPDATE hms.lab_results SET result_status='invalid' WHERE id='b3000000-0000-4000-8000-000000000001'", 'invalid result status'],
      ["UPDATE hms.lab_results SET critical_result=true WHERE id='b3000000-0000-4000-8000-000000000001'", 'critical final without notification'],
      ["UPDATE hms.lab_results SET version_number=0 WHERE id='b3000000-0000-4000-8000-000000000001'", 'invalid result version'],
      ["INSERT INTO hms.lab_result_versions(lab_result_id,version_number,snapshot,correction_reason,actor_staff_id) VALUES('b3000000-0000-4000-8000-000000000001',0,'{}','test','a6000000-0000-4000-8000-000000000002')", 'invalid correction version'],
      ["INSERT INTO hms.lab_result_versions(lab_result_id,version_number,snapshot,correction_reason,actor_staff_id) VALUES('ffffffff-ffff-4fff-8fff-ffffffffffff',1,'{}','test','a6000000-0000-4000-8000-000000000002')", 'invalid correction result FK'],
    ];
    for (const [sql, label] of invalidStatusCases) {
      await assert.rejects(query(sql), (error) => {
        assert.ok(['23514', '23503'].includes(error.code), `${label}: ${error.code}`);
        return true;
      }, label);
    }

    const invalidRelationships = [
      ["INSERT INTO hms.lab_order_items(lab_order_id,test_code_snapshot,test_name_snapshot,status) VALUES('ffffffff-ffff-4fff-8fff-ffffffffffff','x','x','draft')", 'missing order FK'],
      ["UPDATE hms.lab_results SET lab_order_item_id=(SELECT id FROM hms.lab_order_items WHERE lab_order_id='b1000000-0000-4000-8000-000000000002') WHERE id='b3000000-0000-4000-8000-000000000001'", 'result/order-item mismatch'],
      ["UPDATE hms.lab_results SET specimen_id='b2000000-0000-4000-8000-000000000002' WHERE id='b3000000-0000-4000-8000-000000000001'", 'result/specimen/order mismatch'],
      ["UPDATE hms.specimens SET patient_id='a2000000-0000-4000-8000-000000000001' WHERE id='b2000000-0000-4000-8000-000000000001'", 'specimen patient mismatch'],
      ["UPDATE hms.lab_results SET patient_id='a2000000-0000-4000-8000-000000000001' WHERE id='b3000000-0000-4000-8000-000000000001'", 'result patient mismatch'],
      ["INSERT INTO hms.lab_order_items(lab_order_id,test_id,test_code_snapshot,test_name_snapshot,status) VALUES('b1000000-0000-4000-8000-000000000002','ab000000-0000-4000-8000-000000000001','CBC-P14-001','Complete Blood Count','draft')", 'duplicate order test'],
    ];
    for (const [sql, label] of invalidRelationships) {
      await assert.rejects(query(sql), (error) => {
        assert.ok(['23503', '23505'].includes(error.code), `${label}: ${error.code}`);
        return true;
      }, label);
    }

    const constraintState = await query(`SELECT count(*)::int AS invalid
      FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
      WHERE n.nspname='hms' AND NOT c.convalidated`);
    assert.equal(constraintState.rows[0].invalid, 0);
    const requiredForeignKeys = await query(`SELECT conname FROM pg_constraint
      WHERE conrelid IN ('hms.specimens'::regclass,'hms.lab_results'::regclass)
        AND conname=ANY(ARRAY['specimens_order_patient_fk','lab_results_order_patient_fk',
        'lab_results_order_item_order_fk','lab_results_specimen_order_fk'])`);
    assert.equal(requiredForeignKeys.rowCount, 4);
    const requiredIndexes = await query(`SELECT indexname FROM pg_indexes WHERE schemaname='hms'
      AND indexname=ANY(ARRAY['lab_order_items_order_test_key','lab_results_order_item_idx',
      'lab_result_versions_result_idx','specimens_patient_accession_key'])`);
    assert.equal(requiredIndexes.rowCount, 4);
    const permissions = await query(`SELECT code,name,module,description FROM hms.permissions
      WHERE code=ANY(ARRAY['lab_orders.submit','specimens.process','specimens.reject',
      'lab_results.verify','lab_results.correct','lab_results.critical_notify','lab_orders.delete']) ORDER BY code`);
    assert.equal(permissions.rowCount, 7);
    const metadata = new Map(permissions.rows.map((permission) => [permission.code, permission]));
    for (const [code, name, description] of [
      ['lab_orders.submit', 'Submit Laboratory Orders', 'Submit a draft laboratory order'],
      ['specimens.process', 'Process Specimens', 'Move a received specimen through processing'],
      ['specimens.reject', 'Reject Specimens', 'Reject a specimen with a required reason'],
      ['lab_results.verify', 'Verify Laboratory Results', 'Verify and finalize preliminary results'],
      ['lab_results.correct', 'Correct Final Laboratory Results', 'Create an audited correction to a finalized result'],
      ['lab_results.critical_notify', 'Record Critical Result Notification', 'Record a complete notification of a critical result'],
    ]) {
      assert.deepEqual(metadata.get(code), { code, name, module: 'laboratory', description });
    }
    assert.equal(metadata.get('lab_orders.delete').name, 'Delete laboratory orders');
    assert.equal((await query('SELECT count(*)::int AS grants FROM hms.role_permissions')).rows[0].grants, 0);

    const orgATest = await query(`INSERT INTO hms.lab_test_catalog(id,organization_id,code,name,active)
      VALUES('ad000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','A-TEST-001','Org A Test',true)`);
    assert.equal(orgATest.rowCount, 1);
    await assert.rejects(query(`INSERT INTO hms.lab_order_items(lab_order_id,test_id,test_code_snapshot,test_name_snapshot,status)
      VALUES('b1000000-0000-4000-8000-000000000001','ad000000-0000-4000-8000-000000000001','A-TEST-001','Org A Test','draft')`),
      (error) => error.code === '23514');

    await query(migration);
    const rerunCounts = await counts();
    assert.equal(rerunCounts.lab_orders, 2);
    assert.equal(rerunCounts.lab_order_items, 2);
    assert.equal(rerunCounts.lab_result_items, 5);
    assert.equal((await query('SELECT count(*)::int AS count FROM pg_trigger WHERE tgname=\'lab_order_items_organization_guard\' AND NOT tgisinternal')).rows[0].count, 1);

    let unknownStatusError;
    try {
      await resetAndSeed('intentionally_invalid_legacy_status');
      await query(migration);
    } catch (error) {
      unknownStatusError = error;
      assertRoutedToTestProject();
      await client.query('ROLLBACK').catch(() => {});
    }
    assert.ok(unknownStatusError);
    assert.match(unknownStatusError.message, /unrecognized hms\.lab_orders\.status values/);
    const unknownRollback = await query(`SELECT count(*)::int orders,to_regclass('hms.lab_order_items')::text order_items,
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema='hms' AND table_name='lab_results' AND column_name='lab_order_item_id') item_column,
      (SELECT status FROM hms.lab_orders WHERE id='b1000000-0000-4000-8000-000000000002') original_status
      FROM hms.lab_orders`);
    assert.equal(unknownRollback.rows[0].orders, 2);
    assert.equal(unknownRollback.rows[0].order_items, null);
    assert.equal(unknownRollback.rows[0].item_column, 0);
    assert.equal(unknownRollback.rows[0].original_status, 'intentionally_invalid_legacy_status');

    let forcedRollbackError;
    try {
      await resetAndSeed();
      const injectedFailure = migration.replace(/COMMIT;\s*$/i, 'SELECT 1/0;\nCOMMIT;');
      assert.notEqual(injectedFailure, migration);
      await query(injectedFailure);
    } catch (error) {
      forcedRollbackError = error;
      assertRoutedToTestProject();
      await client.query('ROLLBACK').catch(() => {});
    }
    assert.ok(forcedRollbackError);
    assert.equal(forcedRollbackError.code, '22012');
    const forcedRollback = await query(`SELECT count(*)::int orders,to_regclass('hms.lab_order_items')::text order_items,
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema='hms' AND table_name='lab_results' AND column_name='lab_order_item_id') item_column
      FROM hms.lab_orders`);
    assert.equal(forcedRollback.rows[0].orders, 2);
    assert.equal(forcedRollback.rows[0].order_items, null);
    assert.equal(forcedRollback.rows[0].item_column, 0);

    await resetAndSeed();
    await query(migration);
    restored = true;
    t.diagnostic(`Migration completed in ${migrationElapsedMs}ms; counts before=${JSON.stringify(before)}, after=${JSON.stringify(after)}.`);
    t.diagnostic(`Unknown-status rollback: ${unknownStatusError.code}; forced rollback: ${forcedRollbackError.code}; rerun preserved counts.`);
  } finally {
    if (!restored) {
      await client.query('ROLLBACK').catch(() => {});
      await resetAndSeed();
      await query(migration);
    }
    await client.end();
  }
});
