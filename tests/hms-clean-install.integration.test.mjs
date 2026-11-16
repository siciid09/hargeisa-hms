import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fingerprintDatabaseSchema } from '../scripts/hms-schema-fingerprint.mjs';
import {
  applyMigrations,
  discoverCleanInstallSeeds,
  discoverMigrations,
  readBaseline,
  readLedgerState,
  recordCleanInstallBaseline,
  sha256,
  verifyDatabaseIdentity,
} from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

const expectedBaselineFingerprint = 'd8381c8f9f615e466bc91f2cae5ebfb99bab3dbab3f2027fee7451d9d665dd92';
const expectedPostAmbulanceFingerprint = '822b36d9ccbfde19e9cd7a878d2577043318a16efaec5645f654ba27d0d311bd';
const expectedRbacChecksum = 'c22c245af71ccf76699f91972d7a33af09bb62c161521f4f5fec3bfda6028520';
const expectedWorkflowChecksum = '4311642fda31dd94b6b7b1ef499ee84e4ea35940ea5ccfa8b0d6cc8119c21a27';
const expectedIcuChecksum = '1ba5efdac9c3311a6151dbf3dda8cdae04983780256a0a661d6790f7dcfc9852';
const expectedNewTables = [
  'emergency_action_requests', 'icu_action_requests', 'icu_stay_staff_assignments',
  'patient_identity_history', 'triage_assessment_history', 'ambulance_action_requests',
  'blood_action_requests', 'blood_component_types', 'blood_donation_qualification_history',
  'blood_donation_screening_evidence', 'blood_donor_eligibility_assessments',
  'blood_donor_facility_access', 'blood_facility_policies', 'blood_grouping_results',
  'blood_issue_receipts', 'blood_record_amendments', 'blood_request_decisions',
  'blood_transfusion_observations', 'blood_transfusion_reactions',
  'blood_transfusion_verifications', 'blood_transfusions', 'blood_unit_movements',
  'blood_unit_qualification_history', 'blood_unit_reservations',
  'dietary_action_requests', 'dietary_catalog_items', 'dietary_clinical_holds',
  'dietary_configurations', 'dietary_eligible_wards', 'dietary_meal_service_events',
  'dietary_meal_services', 'dietary_meal_windows', 'dietary_order_series',
  'dietary_order_versions', 'dietary_service_reviews',
  'medical_gas_action_requests', 'medical_gas_components', 'medical_gas_facility_services',
  'medical_gas_faults', 'medical_gas_inspections', 'medical_gas_inspection_templates',
  'medical_gas_maintenance_links', 'medical_gas_systems',
  'equipment_action_requests', 'equipment_assignment_history', 'asset_maintenance_plans',
  'asset_maintenance_occurrences', 'equipment_inspection_requirements', 'equipment_inspections',
  'asset_maintenance_assignment_history', 'asset_maintenance_verifications',
  'staff_scheduling_action_requests', 'staff_scheduling_history', 'staff_attendance_events',
  'attendance_correction_requests', 'leave_request_history',
  'housekeeping_action_requests', 'housekeeping_task_events', 'housekeeping_tasks',
  'notifications_action_requests',
  'support_action_requests', 'support_ticket_events', 'support_tickets',
  'imaging_critical_followups', 'admission_creation_requests',
];

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('The approved schema artifact contains an unsupported psql client directive.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

async function countRows(client, tableName) {
  const safeName = tableName.replaceAll('"', '""');
  const result = await client.query(`SELECT count(*)::integer AS count FROM hms."${safeName}"`);
  return result.rows[0].count;
}

test('clean disposable install replays the baseline and all discovered HMS workflow migrations', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const seedDiscovery = await discoverCleanInstallSeeds({ baselineInfo });
  const seeds = seedDiscovery.seeds;
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const baselineArtifactPath = new URL(`../${seedDiscovery.manifest.baseline.schemaArtifact}`, import.meta.url);
  const baselineArtifactBytes = await readFile(baselineArtifactPath);
  assert.equal(sha256(baselineArtifactBytes), seedDiscovery.manifest.baseline.schemaArtifactSha256);
  assert.equal(baselineInfo.value.baseline.schemaCapture.fingerprintSha256, expectedBaselineFingerprint);
  assert.deepEqual(seeds.map((seed) => seed.version), [
    '20260930_emergency_triage_rbac_prerequisites',
    '20260930_hargeisa_rbac_replay_prerequisites',
  ]);
  assert.equal(migrations.find((item) => item.version === '20261001_emergency_triage_admin_rbac').checksum, expectedRbacChecksum);
  assert.equal(migrations.find((item) => item.version === '20261001_emergency_triage_workflow').checksum, expectedWorkflowChecksum);
  assert.equal(migrations.find((item) => item.version === '20261002_icu_critical_care_integrity').checksum, expectedIcuChecksum);
  assert.equal(seeds.length, 2);
  const cleanInstallSeeds = seeds;
  const expectedLedgerCount = 1 + cleanInstallSeeds.length + migrations.length;

  const replay = await withDisposablePostgres({ action: async ({ client, target, targetUrl, runId }) => {
    const identity = await verifyDatabaseIdentity(client, target);
    assert.equal(identity.database, target.database);
    assert.equal(identity.user, decodeURIComponent(new URL(targetUrl).username));
    assert.equal(identity.serverPort, target.port);
    assert.ok(identity.serverAddress === '127.0.0.1/32' || identity.serverAddress === '::1/128');
    assert.match(identity.serverVersion, /^17\./);
    assert.equal(identity.transactionReadOnly, 'on');

    const schemaSql = stripPgDumpClientDirectives(baselineArtifactBytes.toString('utf8'));
    await client.query('BEGIN');
    try { await client.query(schemaSql); await client.query('COMMIT'); }
    catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    const baselineFingerprint = await fingerprintDatabaseSchema(client);
    assert.equal(baselineFingerprint, expectedBaselineFingerprint, 'schema-only baseline replay matches pinned baseline');

    const provenance = await recordCleanInstallBaseline({
      client,
      baselineInfo,
      target,
      cleanInstallSeeds,
      provisionerRunId: runId,
    });
    assert.equal(provenance.database, target.database);
    const beforeApply = await readLedgerState(client, baselineInfo, migrations, 'local-test', cleanInstallSeeds);
    assert.equal(beforeApply.cleanInstall, true);
    assert.equal(beforeApply.migrationStates.find((item) => item.cleanInstallOnly).state, 'pending');
    assert.equal(beforeApply.migrationStates.find((item) => item.version === '20260930_hargeisa_rbac_replay_prerequisites').state, 'pending');
    assert.equal(beforeApply.migrationStates.find((item) => item.version === '20261001_emergency_triage_admin_rbac').state, 'clean-install-prerequisite-required');

    const coreCompleted = await applyMigrations({ client, baselineInfo, migrations: migrations.slice(0, 6), cleanInstallSeeds, targetProjectRef: 'local-test' });
    assert.deepEqual(coreCompleted, [
      '20260930_emergency_triage_rbac_prerequisites.sql',
      '20260930_hargeisa_rbac_replay_prerequisites.sql',
      '20261001_emergency_triage_admin_rbac.sql',
      '20261001_emergency_triage_workflow.sql',
      '20261002_icu_critical_care_integrity.sql',
      '20261003_ambulance_transport_workflow.sql',
      '20261003_ambulance_workflow_hardening.sql',
      '20261003_blood_bank_transfusion_workflow.sql',
    ]);

    const preDietaryFingerprint = await fingerprintDatabaseSchema(client);
    assert.equal(preDietaryFingerprint, expectedPostAmbulanceFingerprint, 'existing pinned schema remains unchanged before the new tail migrations');
    const tailCompleted = await applyMigrations({ client, baselineInfo, migrations, cleanInstallSeeds, targetProjectRef: 'local-test' });
    assert.deepEqual(tailCompleted, [
      '20261004_dietary_nutrition_workflow.sql',
      '20261004_medical_gas_workflow.sql',
      '20261005_equipment_maintenance_workflow.sql',
      '20261006_equipment_maintenance_verification_rework.sql',
      '20261007_staff_scheduling_attendance_workflow.sql',
      '20261008_administrator_clinical_workflow_rbac.sql',
      '20261008_housekeeping_workflow.sql',
      '20261009_notifications_workflow.sql',
      '20261010_support_helpdesk_workflow.sql',
      '20261011_laboratory_service_request_admin_rbac.sql',
      '20261012_laboratory_order_completion_rbac.sql',
      '20261013_administrator_pharmacy_dispense_rbac.sql',
      '20261014_inventory_fefo_override_permission.sql',
      '20261015_hargeisa_administrator_patient_transfer_accept_rbac.sql',
      '20261016_imaging_critical_follow_up.sql',
      '20261017_imaging_critical_follow_up_actor_scope.sql',
      '20261018_admission_creation_idempotency.sql',
    ]);
    const postFingerprint = await fingerprintDatabaseSchema(client);
    assert.notEqual(postFingerprint, preDietaryFingerprint, 'the discovered tail migrations change the replayed schema');
    assert.match(postFingerprint, /^[a-f0-9]{64}$/, 'the full replay produces a canonical SHA-256 schema fingerprint');
    const equipmentColumns = await client.query(`
      SELECT table_name,column_name FROM information_schema.columns
      WHERE table_schema='hms' AND ((table_name='assets' AND column_name=ANY($1::text[]))
        OR (table_name='asset_maintenance' AND column_name=ANY($2::text[])))
      ORDER BY table_name,column_name
    `, [['lifecycle_status','version','created_by_staff_id','updated_by_staff_id'], ['organization_id','facility_id','workflow_status','version','verified_by_staff_id','assigned_technician_staff_id','supplier_id','rework_of_id']]);
    assert.equal(equipmentColumns.rows.length, 12, 'existing asset and maintenance records carry additive workflow and concurrency fields');
    const equipmentGuards = await client.query(`
      SELECT conname FROM pg_constraint WHERE conrelid='hms.assets'::regclass AND conname='assets_lifecycle_status_v1_check'
      UNION ALL SELECT conname FROM pg_constraint WHERE conrelid='hms.asset_maintenance'::regclass AND conname='asset_maintenance_workflow_status_v1_check'
      UNION ALL SELECT tgname FROM pg_trigger WHERE tgrelid='hms.asset_maintenance'::regclass AND tgname='asset_maintenance_protect_equipment_history'
    `);
    assert.equal(equipmentGuards.rows.length, 3, 'controlled lifecycle and immutable maintenance history guards are installed');
    const maintenanceHistoryGuards = await client.query(`
      SELECT
        (SELECT count(*)::integer FROM pg_tables WHERE schemaname='hms'
          AND tablename IN ('asset_maintenance_assignment_history','asset_maintenance_verifications')) AS tables,
        (SELECT count(*)::integer FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
          JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms' AND NOT t.tgisinternal
          AND t.tgname IN ('asset_maintenance_assignment_history_immutable','asset_maintenance_verifications_immutable')) AS immutable_triggers,
        (SELECT count(*)::integer FROM pg_constraint WHERE conrelid='hms.asset_maintenance'::regclass
          AND conname='asset_maintenance_workflow_status_v1_check'
          AND pg_get_constraintdef(oid) LIKE '%returned_for_rework%') AS rework_status_constraint
    `);
    assert.deepEqual(maintenanceHistoryGuards.rows[0], { tables: 2, immutable_triggers: 2, rework_status_constraint: 1 }, 'verification and technician assignment history are append-only and support the rework state');
    const ambulanceHardening = await client.query(`
      SELECT table_name,column_name FROM information_schema.columns
      WHERE table_schema='hms' AND (column_name='version' AND table_name=ANY($1::text[])
        OR table_name='ambulance_requests' AND column_name='patient_transfer_id')
      ORDER BY table_name,column_name
    `, [['ambulances','ambulance_requests','ambulance_dispatches','ambulance_transports','ambulance_handovers','ambulance_crew_assignments']]);
    assert.equal(ambulanceHardening.rows.length, 7, 'concurrency versions and shared transfer link are installed on existing Ambulance records');
    const ambulanceGuards = await client.query(`
      SELECT indexrelid::regclass::text AS index_name FROM pg_index
      WHERE indexrelid='hms.ambulance_dispatches_one_active_vehicle_uq'::regclass AND indisunique
      UNION ALL
      SELECT conname FROM pg_constraint WHERE conrelid='hms.ambulances'::regclass AND conname='ambulances_status_v1_check' AND convalidated
      UNION ALL
      SELECT conname FROM pg_constraint WHERE conrelid='hms.ambulance_requests'::regclass AND conname='ambulance_requests_patient_transfer_id_fkey' AND convalidated
    `);
    assert.equal(ambulanceGuards.rows.length, 3, 'controlled status, active vehicle dispatch, and shared-transfer guards are installed');
    const newTableRows = await client.query(`
      SELECT tablename FROM pg_tables
      WHERE schemaname='hms' AND tablename = ANY($1::text[]) ORDER BY tablename
    `, [expectedNewTables]);
    assert.deepEqual(newTableRows.rows.map((row) => row.tablename), [...expectedNewTables].sort());
    const schedulingWorkflowObjects = await client.query(`
      SELECT (SELECT count(*)::integer FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms' AND NOT t.tgisinternal
        AND t.tgname IN ('staff_scheduling_history_append_only','staff_attendance_events_append_only',
          'leave_request_history_append_only','staff_scheduling_action_requests_guard',
          'staff_scheduling_action_requests_complete_before_commit','staff_shifts_protect_terminal_v1',
          'attendance_protect_terminal_v1','leave_requests_protect_terminal_v1',
          'attendance_correction_requests_decision_guard')) AS triggers,
        (SELECT count(*)::integer FROM pg_indexes WHERE schemaname='hms'
          AND indexname IN ('attendance_staff_date_legacy_v1_uq','attendance_staff_date_shift_v1_uq',
            'staff_scheduling_action_requests_created_v1_idx','staff_scheduling_history_entity_v1_idx',
            'staff_attendance_events_one_type_v1_uq','attendance_corrections_one_pending_v1_uq',
            'leave_request_history_entity_v1_idx')) AS indexes,
        (SELECT count(*)::integer FROM pg_constraint WHERE conname IN (
          'staff_shifts_staff_organization_v1_fkey','attendance_staff_organization_v1_fkey',
          'leave_requests_staff_organization_v1_fkey','attendance_correction_requests_decision_guard')) AS constraints
    `);
    assert.equal(schedulingWorkflowObjects.rows[0].triggers, 9, 'Staff Scheduling lifecycle and append-only guards replay');
    assert.equal(schedulingWorkflowObjects.rows[0].indexes, 7, 'Staff Scheduling query, idempotency, legacy-safe, and shift attendance indexes replay');
    assert.ok(schedulingWorkflowObjects.rows[0].constraints >= 3, 'Staff Scheduling tenant and actor constraints replay');

    const housekeepingWorkflowObjects = await client.query(`
      SELECT (SELECT count(*)::integer FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms' AND NOT t.tgisinternal
        AND t.tgname IN ('housekeeping_tasks_guard','housekeeping_task_events_append_only',
          'housekeeping_task_event_required','housekeeping_action_requests_guard')) AS triggers,
        (SELECT count(*)::integer FROM pg_indexes WHERE schemaname='hms'
          AND indexname IN ('housekeeping_tasks_facility_status_created_idx',
            'housekeeping_tasks_facility_schedule_idx','housekeeping_tasks_location_history_idx',
            'housekeeping_tasks_assignee_status_idx','housekeeping_task_events_task_history_idx')) AS indexes,
        (SELECT count(*)::integer FROM pg_constraint WHERE conname IN (
          'housekeeping_tasks_facility_org_fk','housekeeping_tasks_department_facility_fk',
          'housekeeping_tasks_location_facility_fk','housekeeping_tasks_requester_pair_fk',
          'housekeeping_tasks_assignee_org_fk','housekeeping_tasks_verifier_org_fk',
          'housekeeping_task_events_task_scope_fk','housekeeping_task_events_actor_org_fk',
          'housekeeping_task_events_request_scope_fk')) AS constraints
    `);
    assert.equal(housekeepingWorkflowObjects.rows[0].triggers, 4, 'Housekeeping lifecycle, append-only, and idempotency guards replay');
    assert.equal(housekeepingWorkflowObjects.rows[0].indexes, 5, 'Housekeeping queue, schedule, location, assignment, and history indexes replay');
    assert.equal(housekeepingWorkflowObjects.rows[0].constraints, 9, 'Housekeeping organization, facility, actor, and location constraints replay');

    const notificationsWorkflowObjects = await client.query(`
      SELECT (SELECT count(*)::integer FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms' AND NOT t.tgisinternal
        AND t.tgname IN ('notifications_guard_v1','notifications_action_request_guard_v1',
          'notifications_require_completed_request_v1')) AS triggers,
        (SELECT count(*)::integer FROM pg_indexes WHERE schemaname='hms'
          AND indexname IN ('notifications_v1_recipient_history_idx','notifications_v1_unread_idx',
            'notifications_v1_source_idx','notifications_v1_expiration_idx',
            'notifications_action_requests_created_idx')) AS indexes,
        (SELECT count(*)::integer FROM pg_constraint WHERE conrelid='hms.notifications'::regclass
          AND conname LIKE 'notifications_v1_%') AS notification_constraints
    `);
    assert.deepEqual(notificationsWorkflowObjects.rows[0], { triggers: 3, indexes: 5, notification_constraints: 18 }, 'Notifications lifecycle, idempotency, tenant, and inbox guards replay');
    const supportWorkflowObjects = await client.query(
      "SELECT " +
      "(SELECT count(*)::integer FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid " +
      "JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms' AND NOT t.tgisinternal " +
      "AND t.tgname IN ('support_tickets_guard','support_ticket_events_append_only','support_ticket_event_required'," +
      "'support_action_requests_guard','support_action_requests_complete_before_commit')) AS triggers," +
      "(SELECT count(*)::integer FROM pg_indexes WHERE schemaname='hms' " +
      "AND (indexname LIKE 'support_tickets_%' OR indexname='support_ticket_events_history_idx' " +
      "OR indexname LIKE 'support_staff_%' OR indexname LIKE 'support_facilities_%' " +
      "OR indexname LIKE 'support_departments_%')) AS indexes",
    );
    assert.equal(supportWorkflowObjects.rows[0].triggers, 5, 'Support lifecycle, append-only history, and idempotency guards replay');
    assert.ok(supportWorkflowObjects.rows[0].indexes >= 6 && supportWorkflowObjects.rows[0].indexes <= 10,
      'Support reuses existing composite scope keys and creates only those missing from the clean baseline');

    const identityColumns = await client.query(`
      SELECT column_name, is_nullable FROM information_schema.columns
      WHERE table_schema='hms' AND table_name='patients'
        AND column_name = ANY($1::text[]) ORDER BY column_name
    `, [['first_name', 'medical_record_number', 'identity_status', 'provisional_identifier']]);
    assert.deepEqual(identityColumns.rows, [
      { column_name: 'first_name', is_nullable: 'YES' },
      { column_name: 'identity_status', is_nullable: 'NO' },
      { column_name: 'medical_record_number', is_nullable: 'YES' },
      { column_name: 'provisional_identifier', is_nullable: 'YES' },
    ]);

    const expectedEmergencyColumns = [
      'workflow_status', 'requested_disposition', 'disposition', 'disposition_reason',
      'closed_at', 'version', 'cancellation_reason', 'duplicate_of_event_id',
    ];
    const expectedTriageColumns = [
      'emergency_event_id', 'assessment_status', 'assessment_type', 'supersedes_assessment_id',
      'revision_sequence', 'version', 'acuity_level', 'arrival_mode_code', 'consciousness_code',
      'finalized_at', 'voided_at', 'void_reason', 'correction_reason',
    ];
    const workflowColumns = await client.query(`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema='hms' AND ((table_name='emergency_events' AND column_name=ANY($1::text[]))
        OR (table_name='triage_assessments' AND column_name=ANY($2::text[])))
      ORDER BY table_name, column_name
    `, [expectedEmergencyColumns, expectedTriageColumns]);
    assert.equal(workflowColumns.rows.length, expectedEmergencyColumns.length + expectedTriageColumns.length);

    const dietaryGuards = await client.query(`
      SELECT (SELECT count(*)::integer FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms' AND NOT t.tgisinternal AND t.tgname LIKE 'dietary_%') AS triggers,
        (SELECT count(*)::integer FROM pg_indexes WHERE schemaname='hms' AND indexname LIKE 'dietary_%') AS indexes,
        (SELECT count(*)::integer FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
          JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='hms' AND t.relname LIKE 'dietary_%') AS constraints
    `);
    assert.ok(dietaryGuards.rows[0].triggers >= 12, 'Dietary transition, history, and version guards replay');
    assert.ok(dietaryGuards.rows[0].indexes >= 20, 'Dietary queue, history, and uniqueness indexes replay');
    assert.ok(dietaryGuards.rows[0].constraints >= 50, 'Dietary tenant, parent, actor, and state constraints replay');

    const roles = await client.query(`
      SELECT o.name AS organization_name, r.organization_id IS NULL AS global_role,
             r.code, r.name, r.active, r.is_system_role
      FROM hms.roles r LEFT JOIN hms.organizations o ON o.id = r.organization_id
      ORDER BY o.name NULLS FIRST, r.code
    `);
    assert.deepEqual(roles.rows, [{
      organization_name: null, global_role: true, code: 'admin', name: 'Administrator', active: true, is_system_role: false,
    }, {
      organization_name: 'Hargeisa Group Hospital', global_role: false, code: 'admin', name: 'Administrator', active: true, is_system_role: false,
    }, {
      organization_name: 'Hargeisa Group Hospital', global_role: false, code: 'laboratory-verifier', name: 'Laboratory Verifier', active: true, is_system_role: false,
    }]);
    const permissionRows = await client.query(`SELECT code, module FROM hms.permissions ORDER BY code`);
    assert.equal(permissionRows.rowCount, 188, 'the replay contains 68 clean-install prerequisite permissions and 120 post-baseline migration permissions');
    const existingPermissions = permissionRows.rows.filter((row) => !row.code.startsWith('blood_') && !row.code.startsWith('notifications.') && !row.code.startsWith('support.'));
    const bloodPermissions = permissionRows.rows.filter((row) => row.code.startsWith('blood_'));
    const notificationPermissions = permissionRows.rows.filter((row) => row.code.startsWith('notifications.'));
    const supportPermissions = permissionRows.rows.filter((row) => row.code.startsWith('support.'));
    const equipmentPermissions = permissionRows.rows.filter((row) => row.code.startsWith('asset_maintenance.') || row.code === 'assets.decommission');
    const dietaryPermissions = existingPermissions.filter((row) => row.code.startsWith('dietary.'));
    const medicalGasPermissions = existingPermissions.filter((row) => row.code.startsWith('medical_gas.'));
    const schedulingPermissions = existingPermissions.filter((row) => row.code.startsWith('staff_scheduling.') || row.code.startsWith('attendance.') || row.code.startsWith('leave_requests.'));
    const housekeepingPermissions = existingPermissions.filter((row) => row.code.startsWith('housekeeping.'));
    const permissionCodeOrder = (left, right) => (left.code < right.code ? -1 : left.code > right.code ? 1 : 0);
    assert.deepEqual(existingPermissions.filter((row) => !row.code.startsWith('asset_maintenance.') && row.code !== 'assets.decommission' && !row.code.startsWith('dietary.') && !row.code.startsWith('medical_gas.') && !row.code.startsWith('staff_scheduling.') && !row.code.startsWith('attendance.') && !row.code.startsWith('leave_requests.') && !row.code.startsWith('housekeeping.')).sort(permissionCodeOrder), [
      { code: 'admissions.create', module: 'admissions' },
      { code: 'admissions.read', module: 'admissions' },
      { code: 'admissions.update', module: 'admissions' },
      { code: 'allergies.create', module: 'allergies' },
      { code: 'allergies.read', module: 'allergies' },
      { code: 'ambulance.create', module: 'ambulance' },
      { code: 'ambulance.read', module: 'ambulance' },
      { code: 'ambulance.update', module: 'ambulance' },
      { code: 'appointments.create', module: 'appointments' },
      { code: 'bed_assignments.create', module: 'bed_assignments' },
      { code: 'billing.payments.allocate', module: 'billing' },
      { code: 'billing.payments.create', module: 'billing' },
      { code: 'billing.refunds.approve', module: 'billing' },
      { code: 'billing.refunds.create', module: 'billing' },
      { code: 'billing.refunds.process', module: 'billing' },
      { code: 'care_plans.create', module: 'care_plans' },
      { code: 'care_plans.read', module: 'care_plans' },
      { code: 'clinical_handovers.acknowledge', module: 'nursing' },
      { code: 'clinical_handovers.create', module: 'nursing' },
      { code: 'clinical_notes.create', module: 'clinical_notes' },
      { code: 'clinical_notes.read', module: 'clinical_notes' },
      { code: 'conditions.create', module: 'conditions' },
      { code: 'conditions.read', module: 'conditions' },
      { code: 'discharges.create', module: 'discharges' },
      { code: 'discharges.update', module: 'discharges' },
      { code: 'emergency_events.create', module: 'emergency_events' },
      { code: 'emergency_events.delete', module: 'emergency_events' },
      { code: 'emergency_events.read', module: 'emergency_events' },
      { code: 'emergency_events.update', module: 'emergency_events' },
      { code: 'encounters.create', module: 'encounters' },
      { code: 'encounters.read', module: 'encounters' },
      { code: 'facilities.read', module: 'facilities' },
      { code: 'goods_receipts.create', module: 'procurement' },
      { code: 'goods_receipts.post', module: 'procurement' },
      { code: 'imaging_reports.correct', module: 'imaging' },
      { code: 'imaging_reports.critical_notify', module: 'imaging' },
      { code: 'imaging_reports.follow_up', module: 'imaging' },
      { code: 'imaging_reports.verify', module: 'imaging' },
      { code: 'inventory.fefo_override', module: 'inventory' },
      { code: 'lab_orders.complete', module: 'laboratory' },
      { code: 'lab_orders.create', module: 'laboratory' },
      { code: 'lab_orders.submit', module: 'laboratory' },
      { code: 'lab_orders.update', module: 'laboratory' },
      { code: 'lab_results.correct', module: 'laboratory' },
      { code: 'lab_results.create', module: 'laboratory' },
      { code: 'lab_results.update', module: 'laboratory' },
      { code: 'lab_results.verify', module: 'laboratory' },
      { code: 'lab_test_catalog.read', module: 'laboratory' },
      { code: 'medication_administrations.create', module: 'pharmacy' },
      { code: 'medication_dispenses.create', module: 'medication_dispenses' },
      { code: 'medication_requests.create', module: 'medication_requests' },
      { code: 'observations.create', module: 'observations' },
      { code: 'observations.read', module: 'observations' },
      { code: 'patient_transfers.accept', module: 'patient_transfers' },
      { code: 'patient_transfers.complete', module: 'patient_transfers' },
      { code: 'patient_transfers.create', module: 'patient_transfers' },
      { code: 'patient_transfers.update', module: 'patient_transfers' },
      { code: 'patients.create', module: 'patients' },
      { code: 'patients.read', module: 'patients' },
      { code: 'patients.update', module: 'patients' },
      { code: 'procedures.create', module: 'procedures' },
      { code: 'procedures.read', module: 'procedures' },
      { code: 'referrals.create', module: 'referrals' },
      { code: 'referrals.read', module: 'referrals' },
      { code: 'service_requests.create', module: 'service_requests' },
      { code: 'service_requests.read', module: 'service_requests' },
      { code: 'specimens.create', module: 'laboratory' },
      { code: 'specimens.process', module: 'laboratory' },
      { code: 'specimens.update', module: 'laboratory' },
      { code: 'triage_assessments.create', module: 'triage_assessments' },
      { code: 'triage_assessments.delete', module: 'triage_assessments' },
      { code: 'triage_assessments.read', module: 'triage_assessments' },
      { code: 'triage_assessments.update', module: 'triage_assessments' },
    ].sort(permissionCodeOrder));
    assert.equal(equipmentPermissions.length, 4);
    assert.deepEqual(equipmentPermissions, [
      { code: 'asset_maintenance.authorize', module: 'Asset Maintenance' },
      { code: 'asset_maintenance.configure', module: 'Asset Maintenance' },
      { code: 'asset_maintenance.verify', module: 'Asset Maintenance' },
      { code: 'assets.decommission', module: 'Assets' },
    ]);
    assert.deepEqual(notificationPermissions, [
      { code: 'notifications.create', module: 'Notifications' },
      { code: 'notifications.read', module: 'Notifications' },
      { code: 'notifications.update', module: 'Notifications' },
    ]);
    assert.deepEqual(supportPermissions, [
      { code: 'support.assign', module: 'Support' },
      { code: 'support.close', module: 'Support' },
      { code: 'support.create', module: 'Support' },
      { code: 'support.manage', module: 'Support' },
      { code: 'support.read', module: 'Support' },
      { code: 'support.resolve', module: 'Support' },
      { code: 'support.update', module: 'Support' },
    ]);
    assert.equal(dietaryPermissions.length, 17);
    assert.ok(dietaryPermissions.every((row) => row.module === 'Dietary'));
    assert.equal(medicalGasPermissions.length, 6);
    assert.ok(medicalGasPermissions.every((row) => row.module === 'Medical Gas'));
    assert.equal(schedulingPermissions.length, 15);
    assert.ok(schedulingPermissions.every((row) => row.module === 'Staff Scheduling'));
    assert.equal(housekeepingPermissions.length, 7);
    assert.ok(housekeepingPermissions.every((row) => row.module === 'Housekeeping'));
    assert.equal(bloodPermissions.length, 54);
    assert.ok(bloodPermissions.every((row) => row.module === 'Blood Bank'));
    const grants = await client.query(`
      SELECT o.name AS organization_name, r.code AS role_code, p.code AS permission_code
      FROM hms.role_permissions rp
      JOIN hms.roles r ON r.id=rp.role_id
      LEFT JOIN hms.organizations o ON o.id=r.organization_id
      JOIN hms.permissions p ON p.id=rp.permission_id
      ORDER BY o.name NULLS FIRST, r.code, p.code
    `);
    assert.equal(grants.rowCount, 30);
    assert.ok(grants.rows.every((row) => !row.permission_code.startsWith('notifications.')), 'Notifications permissions are catalogued without granting them to roles');
    assert.ok(grants.rows.every((row) => !row.permission_code.startsWith('support.')), 'Support permissions are catalogued without granting them to roles');
    assert.ok(grants.rows.every((row) => !row.permission_code.startsWith('staff_scheduling.') && !row.permission_code.startsWith('attendance.') && !row.permission_code.startsWith('leave_requests.')), 'no Staff Scheduling permissions are granted to any role by migration');
    assert.ok(grants.rows.every((row) => !row.permission_code.startsWith('housekeeping.')), 'Housekeeping permissions are catalogued without granting them to roles');
    assert.ok(grants.rows.every((row) => row.permission_code !== 'patient_transfers.complete'), 'patient_transfers.complete is catalogued without granting it to any role');
    const grantPairs = grants.rows.map(({ organization_name, role_code, permission_code }) => [organization_name, role_code, permission_code]);
    const expectedGlobalAdminPermissions = [
      'emergency_events.create', 'emergency_events.delete', 'emergency_events.read', 'emergency_events.update',
      'triage_assessments.create', 'triage_assessments.delete', 'triage_assessments.read', 'triage_assessments.update',
    ];
    const expectedHargeisaAdminPermissions = [
      'clinical_notes.read', 'encounters.read',
      'emergency_events.create', 'emergency_events.delete', 'emergency_events.read', 'emergency_events.update',
      'facilities.read', 'lab_orders.complete', 'lab_orders.create', 'lab_test_catalog.read',
      'medication_dispenses.create', 'medication_requests.create', 'patients.read', 'patient_transfers.accept',
      'service_requests.create', 'service_requests.read',
      'triage_assessments.create', 'triage_assessments.delete', 'triage_assessments.read', 'triage_assessments.update',
    ];
    const expectedGrantPairs = [
      ...expectedGlobalAdminPermissions.map((permission) => [null, 'admin', permission]),
      ...expectedHargeisaAdminPermissions.map((permission) => ['Hargeisa Group Hospital', 'admin', permission]),
      ['Hargeisa Group Hospital', 'laboratory-verifier', 'lab_results.verify'],
      ['Hargeisa Group Hospital', 'laboratory-verifier', 'lab_orders.complete'],
    ].sort((left, right) => (left[0] ?? '').localeCompare(right[0] ?? '') || left[1].localeCompare(right[1]) || left[2].localeCompare(right[2]));
    assert.deepEqual(grantPairs, expectedGrantPairs, 'only the baseline Administrator grants, five synthetic fixture grants, and migration-reviewed Hargeisa grants exist');
    assert.equal(await countRows(client, 'user_roles'), 0, 'no user or tenant role assignments were seeded');
    assert.equal(await countRows(client, 'emergency_events'), 0);
    assert.equal(await countRows(client, 'triage_assessments'), 0);

    const hmsTables = await client.query(`
      SELECT tablename FROM pg_tables
      WHERE schemaname='hms' AND tablename <> 'schema_migrations'
      ORDER BY tablename
    `);
    const rowCounts = new Map();
    for (const { tablename } of hmsTables.rows) rowCounts.set(tablename, await countRows(client, tablename));
    const populatedTables = [...rowCounts.entries()].filter(([, count]) => count > 0).sort(([a], [b]) => a.localeCompare(b));
    assert.deepEqual(populatedTables, [
      ['blood_component_types', 6],
      ['organizations', 1],
      ['permissions', 186],
      ['role_permissions', 30],
      ['roles', 3],
    ], 'only migration-owned reference catalogs and the synthetic clean-install organization/RBAC fixture are populated');

    const ledger = await client.query(`
      SELECT version, migration_name, checksum, record_type, status, details
      FROM hms.schema_migrations ORDER BY id
    `);
    const expectedLedgerRows = [
      ['baseline:20260930', 'baseline:20260930', 'baseline', 'baseline'],
      ...cleanInstallSeeds.map((seed) => [seed.version, seed.name, 'clean_install_seed', 'applied']),
      ...migrations.map((migration) => [migration.version, migration.name, 'migration', 'applied']),
    ];
    assert.deepEqual(ledger.rows.map((row) => [row.version, row.migration_name, row.record_type, row.status]), expectedLedgerRows);
    assert.equal(ledger.rows.length, expectedLedgerCount, 'one baseline, all clean-install seeds, and every discovered migration are recorded');
    assert.equal(ledger.rows[0].checksum.trim(), baselineInfo.checksum);
    const operationChecksums = new Map([...cleanInstallSeeds, ...migrations].map((item) => [item.version, item.checksum]));
    for (const row of ledger.rows.slice(1)) {
      assert.equal(row.checksum.trim(), operationChecksums.get(row.version), `ledger checksum matches discovered operation ${row.version}`);
    }
    assert.ok(ledger.rows.slice(1, 3).every((row) => row.details.provisioner_run_id === runId));

    const finalState = await readLedgerState(client, baselineInfo, migrations, 'local-test', cleanInstallSeeds);
    assert.equal(finalState.cleanInstall, true);
    assert.ok(finalState.migrationStates.every((item) => item.state === 'applied'));
    const remaining = finalState.migrationStates.filter((item) => ['pending', 'adoption-required', 'clean-install-prerequisite-required'].includes(item.state));
    assert.deepEqual(remaining, []);

    const rls = await client.query(`
      SELECT count(*) FILTER (WHERE c.relrowsecurity OR c.relforcerowsecurity)::integer AS enabled,
             (SELECT count(*)::integer FROM pg_policy p JOIN pg_class t ON t.oid=p.polrelid
               JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='hms') AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='hms' AND c.relkind IN ('r','p')
    `);
    assert.equal(Number(rls.rows[0].enabled), 0);
    assert.equal(Number(rls.rows[0].policies), 0);

    return { identity, baselineFingerprint, preDietaryFingerprint, postFingerprint, ledgerCount: ledger.rowCount };
  }});

  assert.equal(replay.cleaned, true, 'only the run-owned disposable database was removed after verification');
  assert.match(replay.database, /^hms_migration_runner_test_/);
  const configuredProvisioner = new URL(process.env.HMS_MIGRATION_TEST_PROVISIONING_URL);
  assert.deepEqual({ host: replay.host, port: replay.port }, { host: configuredProvisioner.hostname, port: Number(configuredProvisioner.port || 5432) });
  assert.equal(replay.result.baselineFingerprint, expectedBaselineFingerprint);
  assert.notEqual(replay.result.postFingerprint, expectedPostAmbulanceFingerprint);
  assert.equal(replay.result.preDietaryFingerprint, expectedPostAmbulanceFingerprint);
  assert.equal(replay.result.ledgerCount, expectedLedgerCount);
});
