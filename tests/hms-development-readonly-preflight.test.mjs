import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runDevelopmentReadOnlyPreflight } from '../scripts/hms-development-readonly-preflight.mjs';

const projectRef = 'urcwaqwiqsoiomqovxrf';
const target = { kind: 'development', database: 'postgres', expectedProjectRef: projectRef, options: {} };
const identity = { database: 'postgres', projectRef, transactionReadOnly: 'on', tls: 'verified by test verifier' };

const tableColumns = {
  organizations: ['id'],
  blood_donors: ['id'],
  blood_donations: ['id', 'facility_id', 'donor_id'],
  blood_units: ['id', 'facility_id', 'donation_id'],
  blood_requests: ['id', 'patient_id', 'encounter_id', 'request_number'],
  blood_crossmatches: ['id', 'blood_request_id', 'blood_unit_id'],
  blood_issues: ['id', 'blood_request_id', 'blood_unit_id'],
  facilities: ['id', 'organization_id'],
  patients: ['id', 'organization_id'],
  encounters: ['id', 'patient_id', 'facility_id'],
  assets: ['id', 'organization_id', 'facility_id'],
  asset_maintenance: ['id', 'asset_id'],
  notifications: ['id', 'organization_id', 'recipient_user_id', 'status', 'created_at', 'read_at', 'recipient_staff_id'],
  staff: ['id', 'organization_id', 'user_id'],
  departments: ['id', 'facility_id'],
  app_users: ['id'],
  permissions: ['code', 'name', 'module', 'description'],
  support_action_requests: ['id'],
  support_tickets: ['id'],
  support_ticket_events: ['id'],
};
const catalogRows = Object.entries(tableColumns).flatMap(([table_name, columns]) => columns.map((column_name) => ({ table_name, column_name })));
const supportRequiredIndexes = [
  { index_name: 'organizations_pkey', table_name: 'organizations', columns: ['id'], is_valid: true, is_ready: true, is_non_partial: true, predicate: null },
  { index_name: 'app_users_pkey', table_name: 'app_users', columns: ['id'], is_valid: true, is_ready: true, is_non_partial: true, predicate: null },
  { index_name: 'permissions_code_key', table_name: 'permissions', columns: ['code'], is_valid: true, is_ready: true, is_non_partial: true, predicate: null },
];

function makeClient({ readOnly = 'on', schemaRows = catalogRows, uniqueIndexRows = supportRequiredIndexes, supportIndexNameObjects = [] } = {}) {
  const calls = [];
  return {
    calls,
    async connect() { calls.push('CONNECT'); },
    async query(sql) {
      calls.push(sql);
      if (sql === 'SELECT current_setting(\'transaction_read_only\') AS read_only') return { rows: [{ read_only: readOnly }] };
      if (sql.startsWith('SELECT c.relname AS table_name')) return { rows: schemaRows };
      if (sql.startsWith('WITH unique_indexes AS')) return { rows: uniqueIndexRows };
      if (sql.startsWith('SELECT c.relname AS object_name')) return { rows: supportIndexNameObjects };
      if (sql.startsWith('SELECT ic.relname AS index_name')) return { rows: uniqueIndexRows };
      if (sql.includes('support_named_constraint_count')) return { rows: [{ support_named_constraint_count: 24 }] };
      if (sql.startsWith('SELECT\n')) {
        if (sql.includes('unresolved_organization_ownership')) return { rows: [{ legacy_rows_examined: 0, unresolved_organization_ownership: 0, duplicate_request_number_groups: 0, cross_organization_reference_rows: 0 }] };
        if (sql.includes('missing_linked_assets')) return { rows: [{ maintenance_records_examined: 0, missing_linked_assets: 0, unresolved_organization_scope: 0, asset_maintenance_scope_mismatches: 0 }] };
        if (sql.includes('missing_recipient_user')) return { rows: [{ notification_rows_examined: 0, missing_recipient_user: 0, missing_recipient_staff: 0, missing_organization_scope: 0, invalid_facility_scope: 0, invalid_department_scope: 0, missing_created_timestamp: 0, read_without_read_timestamp: 0, legacy_status_rows: 0, status_counts: { unread: 0, read: 0 } }] };
        if (sql.includes('staff_id_org_user_duplicate_groups')) return { rows: [{ staff_id_org_user_duplicate_groups: 0, staff_id_org_duplicate_groups: 0, facility_id_org_duplicate_groups: 0, department_id_facility_duplicate_groups: 0 }] };
        if (sql.includes('support_trigger_count')) return { rows: [{ support_trigger_count: 0, support_function_count: 0, support_permission_definition_count: 0 }] };
      }
      if (sql === 'BEGIN TRANSACTION READ ONLY' || sql === 'ROLLBACK') return { rows: [] };
      throw new Error('Unexpected SQL in preflight test.');
    },
    async end() { calls.push('END'); },
  };
}

test('preflight executes only fixed SELECT diagnostics inside a verified read-only transaction and rolls back', async () => {
  const client = makeClient();
  let resolved;
  const result = await runDevelopmentReadOnlyPreflight([], {
    resolveTarget: async (input) => { resolved = input; return target; },
    verifyDatabaseIdentity: async (connectedClient, resolvedTarget) => {
      assert.equal(connectedClient, client);
      assert.equal(resolvedTarget, target);
      assert.ok(client.calls.includes('CONNECT'));
      return identity;
    },
    ClientClass: class { constructor() { return client; } },
  });

  assert.equal(resolved.mode, 'development');
  assert.equal(resolved.flags.get('expected-project-ref'), projectRef);
  assert.deepEqual(result, {
    targetVerified: true,
    tlsVerified: true,
    transactionReadOnly: true,
      results: {
      bloodBank: { available: true, requestNumberColumnPresent: true, legacy_rows_examined: 0, unresolved_organization_ownership: 0, duplicate_request_number_groups: 0, cross_organization_reference_rows: 0 },
      equipment: { available: true, maintenance_records_examined: 0, missing_linked_assets: 0, unresolved_organization_scope: 0, asset_maintenance_scope_mismatches: 0 },
      notifications: { available: true, recipientStaffColumnPresent: true, notification_rows_examined: 0, missing_recipient_user: 0, missing_recipient_staff: 0, missing_organization_scope: 0, invalid_facility_scope: 0, invalid_department_scope: 0, missing_created_timestamp: 0, read_without_read_timestamp: 0, legacy_status_rows: 0, status_counts: { unread: 0, read: 0 } },
      support: {
        requiredBaseTablesPresent: true,
        missingPrerequisiteCount: 0,
        requiredSchemaChecks: {
          organizationsTablePresent: true,
          organizationsIdColumnPresent: true,
          appUsersIdUniqueIndexPresent: true,
          organizationsIdUniqueIndexPresent: true,
          permissionsCodeUniqueIndexPresent: true,
          permissionMetadataColumnsPresent: true,
        },
        supportTableCountPresent: 3,
        duplicateKeyChecksAvailable: true,
        staff_id_org_user_duplicate_groups: 0,
        staff_id_org_duplicate_groups: 0,
        facility_id_org_duplicate_groups: 0,
        department_id_facility_duplicate_groups: 0,
        support_trigger_count: 0,
        support_function_count: 0,
        support_permission_definition_count: 0,
        support_named_constraint_count: 24,
      },
      uniqueIndexes: supportRequiredIndexes,
      supportIndexNameObjects: [],
    },
  });
  const sqlCalls = client.calls.filter((call) => typeof call === 'string' && call.startsWith('SELECT'));
  assert.ok(sqlCalls.length >= 5);
  const diagnosticCalls = client.calls.filter((call) => typeof call === 'string' && (call.startsWith('SELECT') || call.startsWith('WITH')));
  assert.ok(diagnosticCalls.every((sql) => /^(SELECT|WITH)\b/i.test(sql)));
  assert.ok(diagnosticCalls.every((sql) => !/\b(INSERT|UPDATE|DELETE|MERGE|ALTER|CREATE|DROP|TRUNCATE)\b/i.test(sql)));
  const supportConstraintsSql = client.calls.find((sql) => typeof sql === 'string' && sql.includes('support_named_constraint_count'));
  assert.ok(supportConstraintsSql);
  assert.match(supportConstraintsSql, /pg_catalog\.pg_constraint/);
  assert.match(supportConstraintsSql, /c\.convalidated/);
  assert.ok(client.calls.includes('BEGIN TRANSACTION READ ONLY'));
  const readOnlyCheckIndex = client.calls.indexOf('SELECT current_setting(\'transaction_read_only\') AS read_only');
  const catalogQueryIndex = client.calls.findIndex((sql) => typeof sql === 'string' && sql.startsWith(CATALOG_SQL_MARKER));
  assert.ok(readOnlyCheckIndex >= 0 && catalogQueryIndex > readOnlyCheckIndex);
  assert.ok(client.calls.includes('ROLLBACK'));
  assert.equal(client.calls.at(-1), 'END');
});

test('preflight reports only the relevant unique-index shapes from read-only catalogs', async () => {
  const indexes = [
    { index_name: 'maintenance_asset_key', table_name: 'asset_maintenance', columns: ['id', 'asset_id'], is_valid: true, is_ready: true, is_non_partial: true, predicate: null },
    { index_name: 'staff_org_user_key', table_name: 'staff', columns: ['organization_id', 'id', 'user_id'], is_valid: true, is_ready: true, is_non_partial: true, predicate: null },
  ];
  const client = makeClient({ uniqueIndexRows: indexes });
  const result = await runDevelopmentReadOnlyPreflight([], {
    resolveTarget: async () => target,
    verifyDatabaseIdentity: async () => identity,
    ClientClass: class { constructor() { return client; } },
  });

  assert.deepEqual(result.results.uniqueIndexes, indexes);
  const catalogSql = client.calls.find((call) => typeof call === 'string' && call.startsWith('WITH unique_indexes AS'));
  assert.ok(catalogSql);
  assert.match(catalogSql, /FROM pg_catalog\.pg_index/);
  assert.match(catalogSql, /i\.indisunique/);
  assert.match(catalogSql, /support_staff_id_org_user_uq/);
  assert.ok(client.calls.indexOf(catalogSql) > client.calls.indexOf('SELECT current_setting(\'transaction_read_only\') AS read_only'));
  assert.ok(client.calls.includes('ROLLBACK'));
});

test('Support preflight verifies the exact organization, app-user, and permission schema prerequisites', async (t) => {
  const passingClient = makeClient();
  const passing = await runDevelopmentReadOnlyPreflight([], {
    resolveTarget: async () => target,
    verifyDatabaseIdentity: async () => identity,
    ClientClass: class { constructor() { return passingClient; } },
  });
  assert.deepEqual(passing.results.support.requiredSchemaChecks, {
    organizationsTablePresent: true,
    organizationsIdColumnPresent: true,
    appUsersIdUniqueIndexPresent: true,
    organizationsIdUniqueIndexPresent: true,
    permissionsCodeUniqueIndexPresent: true,
    permissionMetadataColumnsPresent: true,
  });
  assert.equal(passing.results.support.requiredBaseTablesPresent, true);

  const cases = [
    {
      name: 'organization table/id missing',
      options: { schemaRows: catalogRows.filter((row) => row.table_name !== 'organizations') },
      check: (support) => {
        assert.equal(support.requiredSchemaChecks.organizationsTablePresent, false);
        assert.equal(support.requiredSchemaChecks.organizationsIdColumnPresent, false);
        assert.equal(support.requiredBaseTablesPresent, false);
      },
    },
    {
      name: 'organizations(id) index missing',
      options: { uniqueIndexRows: supportRequiredIndexes.filter((index) => index.table_name !== 'organizations') },
      check: (support) => assert.equal(support.requiredSchemaChecks.organizationsIdUniqueIndexPresent, false),
    },
    {
      name: 'app_users(id) index missing',
      options: { uniqueIndexRows: supportRequiredIndexes.filter((index) => index.table_name !== 'app_users') },
      check: (support) => assert.equal(support.requiredSchemaChecks.appUsersIdUniqueIndexPresent, false),
    },
    {
      name: 'permissions(code) index missing',
      options: { uniqueIndexRows: supportRequiredIndexes.filter((index) => index.table_name !== 'permissions') },
      check: (support) => assert.equal(support.requiredSchemaChecks.permissionsCodeUniqueIndexPresent, false),
    },
    {
      name: 'permission metadata column missing',
      options: { schemaRows: catalogRows.filter((row) => !(row.table_name === 'permissions' && row.column_name === 'description')) },
      check: (support) => {
        assert.equal(support.requiredSchemaChecks.permissionMetadataColumnsPresent, false);
        assert.equal(support.requiredBaseTablesPresent, false);
      },
      checkOtherResults: (result) => {
        assert.equal(result.results.bloodBank.available, true);
        assert.equal(result.results.equipment.available, true);
      },
    },
  ];

  for (const scenario of cases) {
    await t.test(scenario.name, async () => {
      const client = makeClient(scenario.options);
      const result = await runDevelopmentReadOnlyPreflight([], {
        resolveTarget: async () => target,
        verifyDatabaseIdentity: async () => identity,
        ClientClass: class { constructor() { return client; } },
      });
      scenario.check(result.results.support);
      scenario.checkOtherResults?.(result);
      assert.ok(client.calls.includes('ROLLBACK'));
      assert.equal(client.calls.at(-1), 'END');
    });
  }
});

test('Support required unique indexes must have exact ordered columns and be valid, ready, and non-partial', async (t) => {
  const cases = [
    { name: 'wrong column order', changes: { columns: ['organization_id', 'id'] } },
    { name: 'invalid index', changes: { is_valid: false } },
    { name: 'not ready', changes: { is_ready: false } },
    { name: 'partial index', changes: { is_non_partial: false } },
  ];

  for (const scenario of cases) {
    await t.test(scenario.name, async () => {
      const indexes = supportRequiredIndexes.map((index) => index.table_name === 'organizations'
        ? { ...index, ...scenario.changes }
        : index);
      const client = makeClient({ uniqueIndexRows: indexes });
      const result = await runDevelopmentReadOnlyPreflight([], {
        resolveTarget: async () => target,
        verifyDatabaseIdentity: async () => identity,
        ClientClass: class { constructor() { return client; } },
      });
      assert.equal(result.results.support.requiredSchemaChecks.organizationsIdUniqueIndexPresent, false);
      assert.ok(client.calls.includes('ROLLBACK'));
    });
  }
});

test('preflight checks Support index names for collisions even when an object is not an index', async () => {
  const objects = [{ object_name: 'support_staff_id_org_user_uq', object_kind: 'r' }];
  const client = makeClient({ supportIndexNameObjects: objects });
  const result = await runDevelopmentReadOnlyPreflight([], {
    resolveTarget: async () => target,
    verifyDatabaseIdentity: async () => identity,
    ClientClass: class { constructor() { return client; } },
  });

  assert.deepEqual(result.results.supportIndexNameObjects, objects);
  const sql = client.calls.find((call) => typeof call === 'string' && call.startsWith('SELECT c.relname AS object_name'));
  assert.ok(sql);
  assert.match(sql, /FROM pg_catalog\.pg_class/);
  assert.ok(client.calls.indexOf(sql) > client.calls.indexOf('SELECT current_setting(\'transaction_read_only\') AS read_only'));
});

const CATALOG_SQL_MARKER = 'SELECT c.relname AS table_name, a.attname AS column_name';

test('preflight rejects arbitrary command-line SQL before resolving or connecting', async () => {
  let resolveCalls = 0;
  let clientCreated = false;
  await assert.rejects(runDevelopmentReadOnlyPreflight(['--query=DELETE FROM hms.patients'], {
    resolveTarget: async () => { resolveCalls += 1; return target; },
    ClientClass: class { constructor() { clientCreated = true; } },
  }), /accepts no command-line arguments/);
  assert.equal(resolveCalls, 0);
  assert.equal(clientCreated, false);
});

test('Blood Bank request-number check reports unavailable when the legacy column is absent', async () => {
  const client = makeClient({
    schemaRows: catalogRows.filter((row) => !(row.table_name === 'blood_requests' && row.column_name === 'request_number')),
  });
  const result = await runDevelopmentReadOnlyPreflight([], {
    resolveTarget: async () => target,
    verifyDatabaseIdentity: async () => identity,
    ClientClass: class { constructor() { return client; } },
  });

  assert.equal(result.results.bloodBank.requestNumberColumnPresent, false);
  assert.equal(result.results.bloodBank.duplicate_request_number_groups, null);
});

test('Support duplicate diagnostics match unique-index keys and ignore NULL-containing keys', async () => {
  const client = makeClient();
  await runDevelopmentReadOnlyPreflight([], {
    resolveTarget: async () => target,
    verifyDatabaseIdentity: async () => identity,
    ClientClass: class { constructor() { return client; } },
  });

  const sql = client.calls.find((call) => typeof call === 'string' && call.includes('staff_id_org_user_duplicate_groups'));
  assert.ok(sql);
  assert.ok(sql.includes('WHERE id IS NOT NULL AND organization_id IS NOT NULL AND user_id IS NOT NULL\n    GROUP BY id, organization_id, user_id HAVING count(*) > 1'));
  assert.ok(sql.includes('WHERE id IS NOT NULL AND organization_id IS NOT NULL\n    GROUP BY id, organization_id HAVING count(*) > 1'));
  assert.ok(sql.includes('FROM hms.facilities\n    WHERE id IS NOT NULL AND organization_id IS NOT NULL\n    GROUP BY id, organization_id HAVING count(*) > 1'));
  assert.ok(sql.includes('FROM hms.departments\n    WHERE id IS NOT NULL AND facility_id IS NOT NULL\n    GROUP BY id, facility_id HAVING count(*) > 1'));
});

test('Blood Bank migration adds a nullable request number without backfilling it and scopes uniqueness', async () => {
  const { readFile } = await import('node:fs/promises');
  const migration = await readFile(new URL('../database/migrations/20261003_blood_bank_transfusion_workflow.sql', import.meta.url), 'utf8');
  assert.match(migration, /ADD COLUMN IF NOT EXISTS request_number text/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS blood_requests_facility_number_uq ON hms\.blood_requests\(organization_id,facility_id,request_number\) WHERE request_number IS NOT NULL/);
  assert.doesNotMatch(migration, /UPDATE\s+hms\.blood_requests\s+(?:AS\s+\w+\s+)?SET\s+[^;]*request_number/is);
});

test('preflight refuses a resolved target other than the fixed development project/database before connecting', async () => {
  let clientCreated = false;
  await assert.rejects(runDevelopmentReadOnlyPreflight([], {
    resolveTarget: async () => ({ ...target, expectedProjectRef: 'differentprojectref' }),
    ClientClass: class { constructor() { clientCreated = true; } },
  }), /not the fixed development project\/database/);
  assert.equal(clientCreated, false);
});

test('preflight runs no diagnostic query when the transaction is not read-only', async () => {
  const client = makeClient({ readOnly: 'off' });
  await assert.rejects(runDevelopmentReadOnlyPreflight([], {
    resolveTarget: async () => target,
    verifyDatabaseIdentity: async () => identity,
    ClientClass: class { constructor() { return client; } },
  }), /transaction_read_only is not on/);
  assert.ok(client.calls.includes('BEGIN TRANSACTION READ ONLY'));
  assert.ok(!client.calls.some((sql) => typeof sql === 'string' && sql.startsWith(CATALOG_SQL_MARKER)));
  assert.ok(client.calls.includes('ROLLBACK'));
  assert.equal(client.calls.at(-1), 'END');
});

test('preflight runs no diagnostic query when identity or TLS verification fails', async () => {
  const client = makeClient();
  await assert.rejects(runDevelopmentReadOnlyPreflight([], {
    resolveTarget: async () => target,
    verifyDatabaseIdentity: async () => { throw new Error('TLS identity rejected'); },
    ClientClass: class { constructor() { return client; } },
  }), /TLS identity rejected/);
  assert.ok(!client.calls.some((sql) => typeof sql === 'string' && sql.startsWith(CATALOG_SQL_MARKER)));
  assert.equal(client.calls.at(-1), 'END');
});
