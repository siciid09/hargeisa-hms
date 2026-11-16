import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { resolveTarget, verifyDatabaseIdentity } from './hms-migration-runner.mjs';

const { Client } = pg;
const DEVELOPMENT_PROJECT_REF = 'urcwaqwiqsoiomqovxrf';
const DEVELOPMENT_DATABASE = 'postgres';

const TABLES = [
  'organizations', 'facilities', 'patients', 'encounters', 'blood_donors', 'blood_donations', 'blood_units',
  'blood_requests', 'blood_crossmatches', 'blood_issues', 'assets', 'asset_maintenance',
  'notifications', 'staff', 'departments', 'app_users', 'permissions', 'support_action_requests',
  'support_tickets', 'support_ticket_events',
];

const REQUIRED_COLUMNS = {
  blood_donors: ['id'],
  blood_donations: ['id', 'facility_id', 'donor_id'],
  blood_units: ['id', 'facility_id', 'donation_id'],
  blood_requests: ['id', 'patient_id', 'encounter_id'],
  blood_crossmatches: ['id', 'blood_request_id', 'blood_unit_id'],
  blood_issues: ['id', 'blood_request_id', 'blood_unit_id'],
  facilities: ['id', 'organization_id'],
  patients: ['id', 'organization_id'],
  encounters: ['id', 'patient_id', 'facility_id'],
  assets: ['id', 'organization_id', 'facility_id'],
  asset_maintenance: ['id', 'asset_id'],
  notifications: ['id', 'organization_id', 'recipient_user_id', 'status', 'created_at', 'read_at'],
  staff: ['id', 'organization_id', 'user_id'],
  departments: ['id', 'facility_id'],
  app_users: ['id'],
  permissions: ['code'],
};

const SUPPORT_REQUIRED_COLUMNS = {
  organizations: ['id'],
  staff: ['id', 'organization_id', 'user_id'],
  facilities: ['id', 'organization_id'],
  departments: ['id', 'facility_id'],
  app_users: ['id'],
  permissions: ['code', 'name', 'module', 'description'],
};

const CATALOG_SQL = `SELECT c.relname AS table_name, a.attname AS column_name
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
WHERE n.nspname = 'hms' AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
  AND c.relname = ANY($1::text[])
ORDER BY c.relname, a.attnum`;

// Report only the composite unique keys relevant to the pending migrations.
// This reads PostgreSQL catalogs only; it does not inspect business rows.
const UNIQUE_INDEXES_SQL = `WITH unique_indexes AS (
  SELECT ic.relname AS index_name, t.relname AS table_name,
    array_agg(a.attname::text ORDER BY k.ordinality) AS columns,
    i.indisvalid AS is_valid, i.indisready AS is_ready,
    (i.indpred IS NULL) AS is_non_partial,
    pg_get_expr(i.indpred, i.indrelid) AS predicate
  FROM pg_catalog.pg_index i
  JOIN pg_catalog.pg_class t ON t.oid = i.indrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
  JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
  JOIN LATERAL unnest(i.indkey) WITH ORDINALITY k(attnum, ordinality)
    ON k.ordinality <= i.indnkeyatts
  LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
  WHERE n.nspname = 'hms' AND (i.indisunique OR ic.relname = ANY(ARRAY[
    'support_staff_id_org_user_uq', 'support_staff_id_org_uq',
    'support_facilities_id_org_uq', 'support_departments_id_facility_uq'
  ]::text[]))
  GROUP BY ic.relname, t.relname, i.indisvalid, i.indisready, i.indpred, i.indrelid
)
SELECT index_name, table_name, columns, is_valid, is_ready, is_non_partial, predicate
FROM unique_indexes
WHERE (table_name = 'facilities' AND columns IN (ARRAY['id','organization_id']::text[], ARRAY['organization_id','id']::text[]))
   OR (table_name = 'locations' AND columns IN (ARRAY['id','facility_id']::text[], ARRAY['facility_id','id']::text[]))
   OR (table_name = 'departments' AND columns IN (ARRAY['id','facility_id']::text[], ARRAY['facility_id','id']::text[]))
   OR (table_name = 'staff' AND columns IN (ARRAY['id','organization_id']::text[], ARRAY['organization_id','id']::text[], ARRAY['id','organization_id','user_id']::text[], ARRAY['organization_id','id','user_id']::text[]))
   OR (table_name = 'assets' AND columns IN (ARRAY['id','organization_id']::text[], ARRAY['organization_id','id']::text[]))
   OR (table_name = 'asset_maintenance' AND columns IN (ARRAY['id','asset_id']::text[], ARRAY['asset_id','id']::text[], ARRAY['id','organization_id']::text[], ARRAY['organization_id','id']::text[]))
   OR (table_name = 'blood_requests' AND columns = ARRAY['organization_id','facility_id','request_number']::text[])
   OR (table_name = 'organizations' AND columns = ARRAY['id']::text[])
   OR (table_name = 'app_users' AND columns = ARRAY['id']::text[])
   OR (table_name = 'permissions' AND columns = ARRAY['code']::text[])
   OR index_name IN ('support_staff_id_org_user_uq', 'support_staff_id_org_uq', 'support_facilities_id_org_uq', 'support_departments_id_facility_uq')
ORDER BY table_name, columns, index_name`;

const SUPPORT_INDEX_NAME_OBJECTS_SQL = `SELECT c.relname AS object_name, c.relkind AS object_kind
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'hms' AND c.relname = ANY($1::text[])
ORDER BY c.relname, c.relkind`;

const BLOOD_SQL = `SELECT
  (SELECT count(*)::int FROM hms.blood_donors) +
  (SELECT count(*)::int FROM hms.blood_donations) +
  (SELECT count(*)::int FROM hms.blood_units) +
  (SELECT count(*)::int FROM hms.blood_requests) +
  (SELECT count(*)::int FROM hms.blood_crossmatches) +
  (SELECT count(*)::int FROM hms.blood_issues) AS legacy_rows_examined,
  (SELECT count(*)::int FROM hms.blood_donations d
    LEFT JOIN hms.facilities f ON f.id::text = to_jsonb(d)->>'facility_id'
    WHERE f.id IS NULL OR f.organization_id IS NULL) +
  (SELECT count(*)::int FROM hms.blood_units u
    LEFT JOIN hms.facilities f ON f.id::text = to_jsonb(u)->>'facility_id'
    WHERE f.id IS NULL OR f.organization_id IS NULL) +
  (SELECT count(*)::int FROM hms.blood_requests r
    LEFT JOIN hms.patients p ON p.id::text = to_jsonb(r)->>'patient_id'
    WHERE p.id IS NULL OR p.organization_id IS NULL) +
  (SELECT count(*)::int FROM hms.blood_crossmatches x
    LEFT JOIN hms.blood_requests r ON r.id::text = to_jsonb(x)->>'blood_request_id'
    LEFT JOIN hms.patients p ON p.id::text = to_jsonb(r)->>'patient_id'
    WHERE r.id IS NULL OR p.id IS NULL OR p.organization_id IS NULL) +
  (SELECT count(*)::int FROM hms.blood_issues i
    LEFT JOIN hms.blood_requests r ON r.id::text = to_jsonb(i)->>'blood_request_id'
    LEFT JOIN hms.patients p ON p.id::text = to_jsonb(r)->>'patient_id'
    WHERE r.id IS NULL OR p.id IS NULL OR p.organization_id IS NULL) AS unresolved_organization_ownership,
  (SELECT count(*)::int FROM (
    SELECT organization_id, facility_id, request_number
    FROM (
      SELECT coalesce(to_jsonb(r)->>'facility_id', to_jsonb(e)->>'facility_id') AS facility_id,
        to_jsonb(r)->>'request_number' AS request_number,
        p.organization_id::text AS organization_id
      FROM hms.blood_requests r
      LEFT JOIN hms.patients p ON p.id::text = to_jsonb(r)->>'patient_id'
      LEFT JOIN hms.encounters e ON e.id::text = to_jsonb(r)->>'encounter_id'
      WHERE nullif(to_jsonb(r)->>'request_number', '') IS NOT NULL
    ) scoped
    WHERE facility_id IS NOT NULL
    GROUP BY organization_id, facility_id, request_number
    HAVING count(*) > 1
  ) duplicate_groups) AS duplicate_request_number_groups,
  (SELECT count(*)::int FROM (
    SELECT d.id FROM hms.blood_donations d
      JOIN hms.blood_donors b ON b.id::text = to_jsonb(d)->>'donor_id'
      JOIN hms.facilities f ON f.id::text = to_jsonb(d)->>'facility_id'
      WHERE b.organization_id IS DISTINCT FROM f.organization_id
    UNION ALL
    SELECT u.id FROM hms.blood_units u
      JOIN hms.blood_donations d ON d.id::text = to_jsonb(u)->>'donation_id'
      JOIN hms.facilities f ON f.id::text = to_jsonb(u)->>'facility_id'
      WHERE (to_jsonb(d)->>'facility_id') IS DISTINCT FROM (to_jsonb(u)->>'facility_id')
        OR (to_jsonb(d)->>'organization_id') IS NOT NULL
          AND (to_jsonb(d)->>'organization_id') IS DISTINCT FROM f.organization_id::text
    UNION ALL
    SELECT r.id FROM hms.blood_requests r
      JOIN hms.patients p ON p.id::text = to_jsonb(r)->>'patient_id'
      LEFT JOIN hms.encounters e ON e.id::text = to_jsonb(r)->>'encounter_id'
      LEFT JOIN hms.facilities f ON f.id::text = coalesce(to_jsonb(r)->>'facility_id', to_jsonb(e)->>'facility_id')
      WHERE (f.id IS NOT NULL AND f.organization_id IS DISTINCT FROM p.organization_id)
        OR (e.id IS NOT NULL AND (to_jsonb(e)->>'patient_id') IS DISTINCT FROM p.id::text)
        OR (e.id IS NOT NULL AND f.id IS NOT NULL AND (to_jsonb(e)->>'facility_id') IS DISTINCT FROM f.id::text)
    UNION ALL
    SELECT x.id FROM hms.blood_crossmatches x
      JOIN hms.blood_requests r ON r.id::text = to_jsonb(x)->>'blood_request_id'
      JOIN hms.blood_units u ON u.id::text = to_jsonb(x)->>'blood_unit_id'
      LEFT JOIN hms.encounters e ON e.id::text = to_jsonb(r)->>'encounter_id'
      WHERE (coalesce(to_jsonb(r)->>'facility_id', to_jsonb(e)->>'facility_id') IS NOT NULL
        AND (to_jsonb(u)->>'facility_id') IS DISTINCT FROM coalesce(to_jsonb(r)->>'facility_id', to_jsonb(e)->>'facility_id'))
        OR (nullif(to_jsonb(x)->>'organization_id', '') IS NOT NULL
          AND (to_jsonb(x)->>'organization_id') IS DISTINCT FROM (SELECT p.organization_id::text FROM hms.patients p WHERE p.id::text = to_jsonb(r)->>'patient_id'))
        OR (nullif(to_jsonb(x)->>'patient_id', '') IS NOT NULL
          AND (to_jsonb(x)->>'patient_id') IS DISTINCT FROM to_jsonb(r)->>'patient_id')
    UNION ALL
    SELECT i.id FROM hms.blood_issues i
      JOIN hms.blood_requests r ON r.id::text = to_jsonb(i)->>'blood_request_id'
      JOIN hms.blood_units u ON u.id::text = to_jsonb(i)->>'blood_unit_id'
      LEFT JOIN hms.encounters e ON e.id::text = to_jsonb(r)->>'encounter_id'
      WHERE (coalesce(to_jsonb(r)->>'facility_id', to_jsonb(e)->>'facility_id') IS NOT NULL
        AND (to_jsonb(u)->>'facility_id') IS DISTINCT FROM coalesce(to_jsonb(r)->>'facility_id', to_jsonb(e)->>'facility_id'))
        OR (nullif(to_jsonb(i)->>'organization_id', '') IS NOT NULL
          AND (to_jsonb(i)->>'organization_id') IS DISTINCT FROM (SELECT p.organization_id::text FROM hms.patients p WHERE p.id::text = to_jsonb(r)->>'patient_id'))
        OR (nullif(to_jsonb(i)->>'facility_id', '') IS NOT NULL
          AND (to_jsonb(i)->>'facility_id') IS DISTINCT FROM coalesce(to_jsonb(r)->>'facility_id', to_jsonb(e)->>'facility_id'))
        OR (to_jsonb(i)->>'patient_id') IS DISTINCT FROM to_jsonb(r)->>'patient_id'
  ) conflicts) AS cross_organization_reference_rows`;

const EQUIPMENT_SQL = `SELECT
  count(*)::int AS maintenance_records_examined,
  count(*) FILTER (WHERE a.id IS NULL)::int AS missing_linked_assets,
  count(*) FILTER (WHERE a.id IS NULL OR a.organization_id IS NULL)::int AS unresolved_organization_scope,
  count(*) FILTER (WHERE a.id IS NOT NULL AND (
    (nullif(to_jsonb(am)->>'organization_id', '') IS NOT NULL
      AND (to_jsonb(am)->>'organization_id') IS DISTINCT FROM a.organization_id::text)
    OR (nullif(to_jsonb(am)->>'facility_id', '') IS NOT NULL
      AND (to_jsonb(am)->>'facility_id') IS DISTINCT FROM a.facility_id::text)
  ))::int AS asset_maintenance_scope_mismatches
FROM hms.asset_maintenance am
LEFT JOIN hms.assets a ON a.id::text = to_jsonb(am)->>'asset_id'`;

const NOTIFICATIONS_SQL = `SELECT
  count(*)::int AS notification_rows_examined,
  count(*) FILTER (WHERE n.recipient_user_id IS NULL)::int AS missing_recipient_user,
  count(*) FILTER (WHERE nullif(to_jsonb(n)->>'recipient_staff_id', '') IS NULL)::int AS missing_recipient_staff,
  count(*) FILTER (WHERE n.organization_id IS NULL)::int AS missing_organization_scope,
  count(*) FILTER (WHERE nullif(to_jsonb(n)->>'facility_id', '') IS NOT NULL AND f.id IS NULL)::int AS invalid_facility_scope,
  count(*) FILTER (WHERE nullif(to_jsonb(n)->>'recipient_department_id', '') IS NOT NULL
    AND (f.id IS NULL OR d.id IS NULL OR d.facility_id IS DISTINCT FROM f.id))::int AS invalid_department_scope,
  count(*) FILTER (WHERE n.created_at IS NULL)::int AS missing_created_timestamp,
  count(*) FILTER (WHERE n.status = 'read' AND n.read_at IS NULL)::int AS read_without_read_timestamp,
  count(*) FILTER (WHERE n.status NOT IN ('unread', 'read') OR n.status IS NULL)::int AS legacy_status_rows,
  coalesce((SELECT jsonb_object_agg(status_key, row_count) FROM (
    SELECT coalesce(status, '<NULL>') AS status_key, count(*)::int AS row_count
    FROM hms.notifications GROUP BY status
  ) status_counts), '{}'::jsonb) AS status_counts
FROM hms.notifications n
LEFT JOIN hms.facilities f ON f.id::text = to_jsonb(n)->>'facility_id'
LEFT JOIN hms.departments d ON d.id::text = to_jsonb(n)->>'recipient_department_id'`;

const SUPPORT_DUPLICATES_SQL = `SELECT
  (SELECT count(*)::int FROM (
    SELECT 1 FROM hms.staff
    WHERE id IS NOT NULL AND organization_id IS NOT NULL AND user_id IS NOT NULL
    GROUP BY id, organization_id, user_id HAVING count(*) > 1
  ) d) AS staff_id_org_user_duplicate_groups,
  (SELECT count(*)::int FROM (
    SELECT 1 FROM hms.staff
    WHERE id IS NOT NULL AND organization_id IS NOT NULL
    GROUP BY id, organization_id HAVING count(*) > 1
  ) d) AS staff_id_org_duplicate_groups,
  (SELECT count(*)::int FROM (
    SELECT 1 FROM hms.facilities
    WHERE id IS NOT NULL AND organization_id IS NOT NULL
    GROUP BY id, organization_id HAVING count(*) > 1
  ) d) AS facility_id_org_duplicate_groups,
  (SELECT count(*)::int FROM (
    SELECT 1 FROM hms.departments
    WHERE id IS NOT NULL AND facility_id IS NOT NULL
    GROUP BY id, facility_id HAVING count(*) > 1
  ) d) AS department_id_facility_duplicate_groups`;

const SUPPORT_OBJECTS_SQL = `SELECT
  (SELECT count(DISTINCT t.tgname)::int FROM pg_catalog.pg_trigger t
    JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'hms' AND NOT t.tgisinternal
      AND t.tgname = ANY($1::text[])) AS support_trigger_count,
  (SELECT count(DISTINCT p.proname)::int FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'hms' AND p.proname = ANY($2::text[])) AS support_function_count,
  (SELECT count(*)::int FROM hms.permissions WHERE code = ANY($3::text[])) AS support_permission_definition_count`;

const SUPPORT_CONSTRAINTS_SQL = `SELECT count(DISTINCT c.conname)::int AS support_named_constraint_count
  FROM pg_catalog.pg_constraint c
  JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'hms' AND c.convalidated
    AND c.conname = ANY($1::text[])`;

function assertNoArgs(argv) {
  if (argv.length !== 0) throw new Error('This diagnostic accepts no command-line arguments; its SQL and target are fixed in code.');
}

function getSchemaInventory(rows) {
  const tables = new Set();
  const columns = new Map();
  for (const row of rows) {
    tables.add(row.table_name);
    if (!columns.has(row.table_name)) columns.set(row.table_name, new Set());
    columns.get(row.table_name).add(row.column_name);
  }
  return { tables, columns };
}

function missingPrerequisites(inventory, requiredTables, requiredColumns = {}) {
  const missing = requiredTables.filter((table) => !inventory.tables.has(table)).map((table) => `hms.${table}`);
  for (const [table, columns] of Object.entries(requiredColumns)) {
    for (const column of columns) {
      if (!inventory.columns.get(table)?.has(column)) missing.push(`hms.${table}.${column}`);
    }
  }
  return missing;
}

async function runDiagnostics(client) {
  const catalog = await client.query(CATALOG_SQL, [TABLES]);
  const uniqueIndexes = (await client.query(UNIQUE_INDEXES_SQL)).rows;
  const supportIndexNameObjects = (await client.query(SUPPORT_INDEX_NAME_OBJECTS_SQL, [[
    'support_staff_id_org_user_uq', 'support_staff_id_org_uq',
    'support_facilities_id_org_uq', 'support_departments_id_facility_uq',
  ]])).rows;
  const inventory = getSchemaInventory(catalog.rows);
  const bloodTables = ['facilities', 'patients', 'encounters', 'blood_donors', 'blood_donations', 'blood_units', 'blood_requests', 'blood_crossmatches', 'blood_issues'];
  const equipmentTables = ['assets', 'asset_maintenance'];
  const notificationTables = ['notifications', 'facilities', 'departments'];
  const supportTables = ['staff', 'facilities', 'departments', 'app_users', 'permissions'];

  const bloodMissing = missingPrerequisites(inventory, bloodTables, REQUIRED_COLUMNS);
  const equipmentMissing = missingPrerequisites(inventory, equipmentTables, REQUIRED_COLUMNS);
  const notificationMissing = missingPrerequisites(inventory, notificationTables, REQUIRED_COLUMNS);
  const supportMissing = missingPrerequisites(inventory, supportTables, SUPPORT_REQUIRED_COLUMNS);
  const supportTablesPresent = ['support_action_requests', 'support_tickets', 'support_ticket_events']
    .filter((table) => inventory.tables.has(table));

  const blood = bloodMissing.length
    ? { available: false, missingPrerequisiteCount: bloodMissing.length }
    : {
      available: true,
      requestNumberColumnPresent: inventory.columns.get('blood_requests')?.has('request_number') === true,
      ...((await client.query(BLOOD_SQL)).rows[0] ?? {}),
    };
  if (!blood.requestNumberColumnPresent) blood.duplicate_request_number_groups = null;

  const equipment = equipmentMissing.length
    ? { available: false, missingPrerequisiteCount: equipmentMissing.length }
    : { available: true, ...(await client.query(EQUIPMENT_SQL)).rows[0] };
  const notifications = notificationMissing.length
    ? { available: false, missingPrerequisiteCount: notificationMissing.length }
    : {
      available: true,
      recipientStaffColumnPresent: inventory.columns.get('notifications')?.has('recipient_staff_id') === true,
      ...(await client.query(NOTIFICATIONS_SQL)).rows[0],
    };
  if (!notifications.recipientStaffColumnPresent) notifications.missing_recipient_staff = null;

  const supportDuplicateColumns = {
    staff: ['id', 'organization_id', 'user_id'],
    facilities: ['id', 'organization_id'],
    departments: ['id', 'facility_id'],
  };
  const supportMissingKeys = missingPrerequisites(inventory, [], supportDuplicateColumns);
  const hasRequiredUniqueIndex = (table, columns) => uniqueIndexes.some((index) =>
    index.table_name === table
    && JSON.stringify(index.columns) === JSON.stringify(columns)
    && index.is_valid === true
    && index.is_ready === true
    && index.is_non_partial === true);
  const support = {
    requiredBaseTablesPresent: supportMissing.length === 0,
    missingPrerequisiteCount: supportMissing.length,
    requiredSchemaChecks: {
      organizationsTablePresent: inventory.tables.has('organizations'),
      organizationsIdColumnPresent: inventory.columns.get('organizations')?.has('id') === true,
      appUsersIdUniqueIndexPresent: hasRequiredUniqueIndex('app_users', ['id']),
      organizationsIdUniqueIndexPresent: hasRequiredUniqueIndex('organizations', ['id']),
      permissionsCodeUniqueIndexPresent: hasRequiredUniqueIndex('permissions', ['code']),
      permissionMetadataColumnsPresent: ['code', 'name', 'module', 'description']
        .every((column) => inventory.columns.get('permissions')?.has(column) === true),
    },
    supportTableCountPresent: supportTablesPresent.length,
    duplicateKeyChecksAvailable: supportMissingKeys.length === 0,
    ...(supportMissingKeys.length
      ? { missingDuplicateKeyColumnCount: supportMissingKeys.length }
      : (await client.query(SUPPORT_DUPLICATES_SQL)).rows[0] ?? {}),
    ...(supportMissing.includes('hms.permissions')
      ? {}
      : (await client.query(SUPPORT_OBJECTS_SQL, [
        ['support_tickets_guard', 'support_ticket_events_append_only', 'support_action_requests_guard', 'support_ticket_event_required', 'support_action_requests_complete_before_commit'],
        ['support_guard_ticket', 'support_guard_ticket_event', 'support_require_ticket_event', 'support_guard_action_request', 'support_require_completed_action_request'],
        ['support.read', 'support.create', 'support.update', 'support.assign', 'support.resolve', 'support.close', 'support.manage'],
      ])).rows[0] ?? {}),
    ...(supportTablesPresent.length !== 3
      ? {}
      : (await client.query(SUPPORT_CONSTRAINTS_SQL, [[
        'support_action_requests_completion_check', 'support_action_requests_actor_operation_key_uq',
        'support_action_requests_id_organization_uq', 'support_action_requests_actor_staff_org_user_fk',
        'support_tickets_id_organization_uq', 'support_tickets_facility_organization_fk',
        'support_tickets_department_facility_fk', 'support_tickets_requester_staff_org_user_fk',
        'support_tickets_assignee_organization_fk', 'support_tickets_department_requires_facility_check',
        'support_tickets_source_reference_pair_check', 'support_tickets_workflow_fields_check',
        'support_tickets_waiting_reason_check', 'support_tickets_resolution_check',
        'support_tickets_cancellation_check', 'support_tickets_resolved_at_check',
        'support_tickets_closed_at_check', 'support_tickets_cancelled_at_check',
        'support_ticket_events_ticket_version_uq', 'support_ticket_events_ticket_scope_fk',
        'support_ticket_events_actor_staff_org_user_fk', 'support_ticket_events_previous_assignee_org_fk',
        'support_ticket_events_assignee_org_fk', 'support_ticket_events_action_request_scope_fk',
      ]])).rows[0] ?? {}),
  };

  return { bloodBank: blood, equipment, notifications, support, uniqueIndexes, supportIndexNameObjects };
}

export async function runDevelopmentReadOnlyPreflight(argv = process.argv.slice(2), dependencies = {}) {
  assertNoArgs(argv);
  const resolver = dependencies.resolveTarget ?? resolveTarget;
  const verifier = dependencies.verifyDatabaseIdentity ?? verifyDatabaseIdentity;
  const ClientClass = dependencies.ClientClass ?? Client;
  const target = await resolver({
    mode: 'development',
    flags: new Map([['expected-project-ref', DEVELOPMENT_PROJECT_REF]]),
  });
  if (target.kind !== 'development'
    || target.expectedProjectRef !== DEVELOPMENT_PROJECT_REF
    || target.database !== DEVELOPMENT_DATABASE) {
    throw new Error('Refusing diagnostic: resolved target is not the fixed development project/database.');
  }

  const client = new ClientClass(target.options);
  let connected = false;
  let transactionOpen = false;
  try {
    await client.connect();
    connected = true;
    const identity = await verifier(client, target);
    if (identity.database !== DEVELOPMENT_DATABASE
      || identity.projectRef !== DEVELOPMENT_PROJECT_REF
      || identity.transactionReadOnly !== 'on'
      || !String(identity.tls).includes('verified')) {
      throw new Error('Refusing diagnostic: database target, read-only identity check, or TLS verification did not pass.');
    }

    await client.query('BEGIN TRANSACTION READ ONLY');
    transactionOpen = true;
    const mode = await client.query("SELECT current_setting('transaction_read_only') AS read_only");
    if (mode.rows[0]?.read_only !== 'on') throw new Error('Refusing diagnostic: transaction_read_only is not on.');
    const results = await runDiagnostics(client);
    await client.query('ROLLBACK');
    transactionOpen = false;
    return { targetVerified: true, tlsVerified: true, transactionReadOnly: true, results };
  } finally {
    if (connected && transactionOpen) await client.query('ROLLBACK').catch(() => {});
    if (connected) await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runDevelopmentReadOnlyPreflight().then((result) => {
    console.log(JSON.stringify(result, null, 2));
  }).catch((error) => {
    console.error(`Development read-only preflight refused or failed: ${error.message}`);
    process.exitCode = 1;
  });
}
