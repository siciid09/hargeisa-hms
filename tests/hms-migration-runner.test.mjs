import assert from 'node:assert/strict';
import { readFile, readdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  MigrationRunnerError,
  adoptMigration,
  applyMigrations,
  assertTargetedMigrationState,
  discoverCleanInstallSeeds,
  discoverMigrations,
  historicalManifestDigest,
  parseEnvFile,
  readBaseline,
  readLedgerState,
  readTargetedMigrationPolicies,
  resolveTarget,
  runCli,
  sha256,
  splitSqlStatements,
  unwrapMigrationTransaction,
  verifyDatabaseIdentity,
  verifyLedgerShape,
} from '../scripts/hms-migration-runner.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('approved baseline protects all 24 historical files and discovers only forward migrations', async () => {
  const baselineInfo = await readBaseline();
  assert.equal(baselineInfo.value.historicalMigrations.length, 24);
  assert.equal(historicalManifestDigest(baselineInfo.value.historicalMigrations), baselineInfo.value.baseline.historicalManifestSha256);
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  assert.deepEqual(migrations.map((item) => item.name), [
    '20261001_emergency_triage_admin_rbac.sql',
    '20261001_emergency_triage_workflow.sql',
    '20261002_icu_critical_care_integrity.sql',
    '20261003_ambulance_transport_workflow.sql',
    '20261003_ambulance_workflow_hardening.sql',
    '20261003_blood_bank_transfusion_workflow.sql',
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
    '20261019_administrator_implemented_module_permissions.sql',
    '20261020_referral_lifecycle_permissions.sql',
    '20261021_audit_log_immutability.sql',
    '20261022_standard_role_permission_mapping.sql',
    '20261023_incident_consent_permissions.sql',
    '20261024_surgery_maternity_permissions.sql',
    '20261025_document_permissions.sql',
    '20261026_auth_rate_limits.sql',
    '20261027_doctor_lab_catalog_read.sql',
    '20261121_opd_queue_flow.sql',
    '20261122_address_regions.sql',
    '20261123_ambulance_caller_details.sql',
    '20261124_blood_donor_messages.sql',
    '20261125_lab_verifier_blood_policies.sql',
    '20261126_staff_self_service_roles.sql',
    '20261127_billing_phase1.sql',
    '20261128_billing_price_needs_price_charges.sql',
    '20261129_medication_requests_updated_at.sql',
    '20261130_security_hardening.sql',
    '20261201_emergency_starters.sql',
    '20261202_blood_ambulance_gas_access.sql',
    '20261203_lab_facility_read.sql',
    '20261204_app_db_role.sql',
    '20261205_user_mfa.sql',
    '20261206_hospital_timezone.sql',
    '20261207_bed_assignment_roles.sql',
    '20261208_patient_app_link_codes.sql',
    '20261209_blood_directed_donation_night_approval.sql',
  ]);
  assert.equal(migrations[0].state, undefined);
  assert.equal(migrations[1].checksum, '4311642fda31dd94b6b7b1ef499ee84e4ea35940ea5ccfa8b0d6cc8119c21a27');
  assert.equal(migrations[2].checksum, '1ba5efdac9c3311a6151dbf3dda8cdae04983780256a0a661d6790f7dcfc9852');
  assert.equal(migrations[3].checksum, 'cd5c729cac6bd7f71b3c331c844fae0c385778a06aa8e1635523c91b639f844d');
  assert.equal(migrations[6].checksum, '3b42f0fcd4a69f375accc6d7c79f366d4ddf35aef41a8e28d6ad1f3428d9cce0');
  assert.equal(migrations[7].checksum, '336389ee1a12e180e9edd1a848fec669e3f4d09cd14118e053a104ea937de5d4');
});

test('clean-install seeds are versioned, checksum-pinned, synthetic, and ordered before their replay prerequisites', async () => {
  const baselineInfo = await readBaseline();
  const { seeds, manifest } = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  assert.equal(manifest.installMode, 'clean-disposable-only');
  assert.equal(manifest.baseline.schemaArtifactSha256, 'dbacff624428b4fc5500e00749cf803235d872711e2114d422843ea9414342d5');
  assert.equal(seeds.length, 2);
  const emergencySeed = seeds.find((seed) => seed.version === '20260930_emergency_triage_rbac_prerequisites');
  const organizationSeed = seeds.find((seed) => seed.version === '20260930_hargeisa_rbac_replay_prerequisites');
  assert.ok(emergencySeed);
  assert.ok(organizationSeed);
  assert.equal(emergencySeed.checksum, 'da79d36a8d0dc5ded073e728922533ab1a8686278884a1c583d4b3cc8fb555b1');
  assert.ok(seeds.every((seed) => seed.version.localeCompare(migrations[0].version, 'en') < 0));
  assert.deepEqual(emergencySeed.requiresBefore, ['20261001_emergency_triage_admin_rbac']);
  assert.match(emergencySeed.sql, /'admin'[\s\S]*'Administrator'[\s\S]*true/);
  assert.doesNotMatch(emergencySeed.sql, /INSERT\s+INTO\s+hms\.role_permissions/i);
  assert.doesNotMatch(emergencySeed.sql, /INSERT\s+INTO\s+hms\.(?:organizations|user_roles)/i);

  assert.equal(organizationSeed.checksum, '8bc8ca5976929ded31248780e48db9788aa6aaa10c82b3c42650b7d06ce0648b');
  assert.deepEqual(organizationSeed.requiresBefore, [], 'clean-install fixture prerequisites must not gate targeted development migrations');
  assert.match(organizationSeed.sql, /INSERT\s+INTO\s+hms\.organizations\s*\(name\)[\s\S]*'Hargeisa Group Hospital'/i);
  assert.match(organizationSeed.sql, /'admin',\s*'Administrator'[\s\S]*false,\s*true/i);
  assert.match(organizationSeed.sql, /'laboratory-verifier',\s*'Laboratory Verifier'[\s\S]*false,\s*true/i);
  assert.match(organizationSeed.sql, /'encounters\.read'[\s\S]*'clinical_notes\.read'[\s\S]*'medication_requests\.create'/i);
  assert.match(organizationSeed.sql, /'encounters\.create'/i);
  assert.match(organizationSeed.sql, /\('encounters\.create',\s*'Create Encounters',\s*'encounters',\s*'Allows creating encounters'\)/i);
  assert.match(organizationSeed.sql, /expected_permission_codes CONSTANT text\[\] := ARRAY\[[\s\S]*'patients\.create'/i);
  assert.match(organizationSeed.sql, /\('patients\.create',\s*'Create Patients',\s*'patients',\s*'Allows creating patients'\)/i);
  assert.match(organizationSeed.sql, /'patients\.update'/i);
  assert.match(organizationSeed.sql, /\('patients\.update',\s*'Update Patients',\s*'patients',\s*'Allows updating patient records'\)/i);
  assert.match(organizationSeed.sql, /'allergies\.read'/i);
  assert.match(organizationSeed.sql, /\('allergies\.read',\s*'View Allergies',\s*'allergies',\s*'Allows viewing allergies'\)/i);
  assert.match(organizationSeed.sql, /'allergies\.create'/i);
  assert.match(organizationSeed.sql, /\('allergies\.create',\s*'Create Allergies',\s*'allergies',\s*'Allows creating allergies'\)/i);
  assert.match(organizationSeed.sql, /'conditions\.read'/i);
  assert.match(organizationSeed.sql, /\('conditions\.read',\s*'View Conditions',\s*'conditions',\s*'Allows viewing conditions'\)/i);
  assert.match(organizationSeed.sql, /'conditions\.create'/i);
  assert.match(organizationSeed.sql, /\('conditions\.create',\s*'Create Conditions',\s*'conditions',\s*'Allows creating conditions'\)/i);
  assert.match(organizationSeed.sql, /'clinical_notes\.create'/i);
  assert.match(organizationSeed.sql, /\('clinical_notes\.create',\s*'Create Clinical Notes',\s*'clinical_notes',\s*'Allows creating clinical notes'\)/i);
  assert.match(organizationSeed.sql, /'observations\.create'/i);
  assert.match(organizationSeed.sql, /\('observations\.create',\s*'Create Observations',\s*'observations',\s*'Allows creating observations'\)/i);
  assert.match(organizationSeed.sql, /'observations\.read'/i);
  assert.match(organizationSeed.sql, /\('observations\.read',\s*'View Observations',\s*'observations',\s*'Allows viewing observations'\)/i);
  assert.match(organizationSeed.sql, /'procedures\.read'/i);
  assert.match(organizationSeed.sql, /\('procedures\.read',\s*'View Procedures',\s*'procedures',\s*'Allows viewing procedures'\)/i);
  assert.match(organizationSeed.sql, /'procedures\.create'/i);
  assert.match(organizationSeed.sql, /\('procedures\.create',\s*'Create Procedures',\s*'procedures',\s*'Allows creating procedures'\)/i);
  assert.match(organizationSeed.sql, /'care_plans\.read'/i);
  assert.match(organizationSeed.sql, /\('care_plans\.read',\s*'View Care Plans',\s*'care_plans',\s*'Allows viewing care plans'\)/i);
  assert.match(organizationSeed.sql, /'care_plans\.create'/i);
  assert.match(organizationSeed.sql, /\('care_plans\.create',\s*'Create Care Plans',\s*'care_plans',\s*'Allows creating care plans'\)/i);
  assert.match(organizationSeed.sql, /'referrals\.read'/i);
  assert.match(organizationSeed.sql, /\('referrals\.read',\s*'View Referrals',\s*'referrals',\s*'Allows viewing referrals'\)/i);
  assert.match(organizationSeed.sql, /'referrals\.create'/i);
  assert.match(organizationSeed.sql, /\('referrals\.create',\s*'Create Referrals',\s*'referrals',\s*'Allows creating referrals'\)/i);
  assert.match(organizationSeed.sql, /'service_requests\.read'[\s\S]*'service_requests\.create'/i);
  assert.match(organizationSeed.sql, /'medication_dispenses\.create'/i);
  assert.match(organizationSeed.sql, /expected_permission_codes CONSTANT text\[\] := ARRAY\[[\s\S]*'medication_administrations\.create'/i);
  assert.match(organizationSeed.sql, /'medication_administrations\.create'/i);
  assert.match(organizationSeed.sql, /\('medication_administrations\.create',\s*'Create Medication Administrations',\s*'pharmacy',\s*'Record medication administration events'\)/i);
  assert.match(organizationSeed.sql, /\('billing\.payments\.create',\s*'Receive payments',\s*'billing',\s*'Record an immutable payment receipt\.'\)/i);
  assert.match(organizationSeed.sql, /\('billing\.payments\.allocate',\s*'Allocate payments',\s*'billing',\s*'Allocate received payments to same-organization invoices\.'\)/i);
  assert.match(organizationSeed.sql, /\('bed_assignments\.create',\s*'Create Bed Assignments',\s*'bed_assignments',\s*'Allows creating bed assignments'\)/i);
  assert.match(organizationSeed.sql, /'discharges\.create'/i);
  assert.match(organizationSeed.sql, /\('discharges\.create',\s*'Create Discharges',\s*'discharges',\s*'Allows creating discharge records'\)/i);
  assert.match(organizationSeed.sql, /'discharges\.update'/i);
  assert.match(organizationSeed.sql, /\('discharges\.update',\s*'Update Discharges',\s*'discharges',\s*'Allows updating discharge records'\)/i);
  assert.match(organizationSeed.sql, /'patient_transfers\.create'/i);
  assert.match(organizationSeed.sql, /\('patient_transfers\.create',\s*'Create Patient Transfers',\s*'patient_transfers',\s*'Allows creating patient transfers'\)/i);
  assert.match(organizationSeed.sql, /'patient_transfers\.complete'/i);
  assert.match(organizationSeed.sql, /\('patient_transfers\.complete',\s*'Complete Patient Transfers',\s*'patient_transfers',\s*'Allows completing patient transfers'\)/i);
  assert.match(organizationSeed.sql, /'patient_transfers\.update'/i);
  assert.match(organizationSeed.sql, /\('patient_transfers\.update',\s*'Update Patient Transfers',\s*'patient_transfers',\s*'Allows updating patient transfers'\)/i);
  assert.doesNotMatch(organizationSeed.sql, /required_(?:admin|verifier)_grants CONSTANT text\[\] := ARRAY\[[^\]]*'(?:discharges\.update|patient_transfers\.(?:create|complete|update))'/i, 'owner-domain permission additions are catalog-only in clean-install replay');
  assert.match(organizationSeed.sql, /\('admissions\.create',\s*'Create Admissions',\s*'admissions',\s*'Allows creating admissions'\)/i);
  assert.match(organizationSeed.sql, /'admissions\.read'/i);
  assert.match(organizationSeed.sql, /\('admissions\.read',\s*'View Admissions',\s*'admissions',\s*'Allows viewing admissions'\)/i);
  assert.match(organizationSeed.sql, /'admissions\.update'/i);
  assert.match(organizationSeed.sql, /\('admissions\.update',\s*'Update Admissions',\s*'admissions',\s*'Allows updating admissions'\)/i);
  assert.match(organizationSeed.sql, /expected_permission_codes CONSTANT text\[\] := ARRAY\[[\s\S]*'appointments\.create'/i);
  assert.match(organizationSeed.sql, /\('appointments\.create',\s*'Create Appointments',\s*'appointments',\s*'Allows creating appointments'\)/i);
  assert.match(organizationSeed.sql, /'goods_receipts\.create'/i);
  assert.match(organizationSeed.sql, /\('goods_receipts\.create',\s*'Create Goods Receipts',\s*'procurement',\s*'Create draft Goods Receipts for approved Purchase Orders\.'\)/i);
  assert.match(organizationSeed.sql, /'goods_receipts\.post'/i);
  assert.match(organizationSeed.sql, /\('goods_receipts\.post',\s*'Post Goods Receipts',\s*'procurement',\s*'Atomically post received goods into Inventory\.'\)/i);
  assert.match(organizationSeed.sql, /expected_permission_codes CONSTANT text\[\] := ARRAY\[[\s\S]*'imaging_reports\.verify'/i);
  assert.match(organizationSeed.sql, /expected_permission_codes CONSTANT text\[\] := ARRAY\[[\s\S]*'imaging_reports\.critical_notify'/i);
  assert.match(organizationSeed.sql, /'imaging_reports\.critical_notify'/i);
  assert.match(organizationSeed.sql, /\('imaging_reports\.critical_notify',\s*'Document critical imaging notification',\s*'imaging',\s*'Record manual notification and acknowledgement of a critical finding\.'\)/i);
  assert.match(organizationSeed.sql, /\('imaging_reports\.verify',\s*'Verify imaging reports',\s*'imaging',\s*'Verify and finalize a preliminary imaging report\.'\)/i);
  assert.match(organizationSeed.sql, /expected_permission_codes CONSTANT text\[\] := ARRAY\[[\s\S]*'imaging_reports\.correct'/i);
  assert.match(organizationSeed.sql, /\('imaging_reports\.correct',\s*'Correct imaging reports',\s*'imaging',\s*'Create a versioned correction or amendment to a finalized report\.'\)/i);
  assert.doesNotMatch(organizationSeed.sql, /required_(?:admin|verifier)_grants CONSTANT text\[\] := ARRAY\[[^\]]*'imaging_reports\.correct'/i, 'imaging_reports.correct is catalog-only in clean-install replay');
  assert.match(organizationSeed.sql, /'clinical_handovers\.create'/i);
  assert.match(organizationSeed.sql, /\('clinical_handovers\.create',\s*'Create Clinical Handovers',\s*'nursing',\s*'Create clinical handovers'\)/i);
  assert.match(organizationSeed.sql, /'clinical_handovers\.acknowledge'/i);
  assert.match(organizationSeed.sql, /\('clinical_handovers\.acknowledge',\s*'Acknowledge Nursing handovers',\s*'nursing',\s*'Acknowledge a handover assigned to the authenticated staff member\.'\)/i);
  assert.match(organizationSeed.sql, /\('lab_results\.verify',\s*'Verify Laboratory Results',\s*'laboratory',\s*'Verify and finalize preliminary results'\)/i);
  assert.match(organizationSeed.sql, /expected_permission_codes CONSTANT text\[\] := ARRAY\[[\s\S]*'lab_orders.submit'[\s\S]*'lab_orders.update'[\s\S]*'specimens.create'[\s\S]*'specimens.update'[\s\S]*'specimens.process'[\s\S]*'lab_results.create'[\s\S]*'lab_results.update'/i);
  assert.match(organizationSeed.sql, /\('lab_orders.submit',\s*'Submit Laboratory Orders',\s*'laboratory',\s*'Submit a draft laboratory order'\)/i);
  assert.match(organizationSeed.sql, /\('lab_orders.update',\s*'Update Laboratory Orders',\s*'laboratory',\s*'Update laboratory orders'\)/i);
  assert.match(organizationSeed.sql, /\('specimens.create',\s*'Create Specimens',\s*'laboratory',\s*'Create laboratory specimen records'\)/i);
  assert.match(organizationSeed.sql, /\('specimens.update',\s*'Update Specimens',\s*'laboratory',\s*'Update laboratory specimen records'\)/i);
  assert.match(organizationSeed.sql, /\('specimens.process',\s*'Process Specimens',\s*'laboratory',\s*'Move a received specimen through processing'\)/i);
  assert.match(organizationSeed.sql, /\('lab_results.create',\s*'Create Laboratory Results',\s*'laboratory',\s*'Create laboratory results'\)/i);
  assert.match(organizationSeed.sql, /\('lab_results.update',\s*'Update Laboratory Results',\s*'laboratory',\s*'Update laboratory results'\)/i);
  assert.match(organizationSeed.sql, /expected_permission_codes CONSTANT text\[\] := ARRAY\[[\s\S]*'lab_results\.correct'/i);
  assert.match(organizationSeed.sql, /\('lab_results\.correct',\s*'Correct Final Laboratory Results',\s*'laboratory',\s*'Create an audited correction to a finalized result'\)/i);
  assert.match(organizationSeed.sql, /'facilities\.read'[\s\S]*'patients\.read'[\s\S]*'lab_test_catalog\.read'[\s\S]*'lab_orders\.create'/i);
  assert.match(organizationSeed.sql, /required_verifier_grants CONSTANT text\[\] := ARRAY\[\s*'lab_results\.verify'\s*\]/i);
  assert.doesNotMatch(organizationSeed.sql, /required_(?:admin|verifier)_grants CONSTANT text\[\] := ARRAY\[[^\]]*'lab_results\.correct'/i, 'lab_results.correct is catalog-only in clean-install replay');
  assert.match(organizationSeed.sql, /INSERT\s+INTO\s+hms\.role_permissions\s*\(role_id, permission_id\)\s*SELECT verifier_id, p\.id\s*FROM hms\.permissions p\s*WHERE p\.code = ANY\(required_verifier_grants\)/i, 'lab_results.verify is granted to the generated Laboratory Verifier role');
  assert.match(organizationSeed.sql, /INSERT\s+INTO\s+hms\.role_permissions\s*\(role_id, permission_id\)\s*SELECT administrator_id, p\.id\s*FROM hms\.permissions p\s*WHERE p\.code = ANY\(required_admin_grants\)/i, 'Administrator receives only its separate prerequisite grants');
  assert.doesNotMatch(organizationSeed.sql, /INSERT\s+INTO\s+hms\.user_roles/i);
  assert.doesNotMatch(organizationSeed.sql, /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i, 'fixture identifiers come from schema defaults');
  assert.equal(migrations[0].checksum, 'c22c245af71ccf76699f91972d7a33af09bb62c161521f4f5fec3bfda6028520');
});

test('existing-target RBAC remains adoption-only and never re-executes its SQL', async () => {
  const baselineInfo = await readBaseline();
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const rbac = migrations.find((item) => item.version === '20261001_emergency_triage_admin_rbac');
  const baseline = baselineInfo.value.baseline;
  const rows = [{
    version: `baseline:${baseline.version}`,
    migration_name: `baseline:${baseline.version}`,
    checksum: baselineInfo.checksum,
    record_type: 'baseline',
    status: 'baseline',
    applied_at: null,
    execution_time_ms: 0,
    details: {
      baseline_version: baseline.version,
      cutoff_version: baseline.cutoffVersion,
      historical_migration_count: baseline.historicalMigrationCount,
      historical_manifest_sha256: baseline.historicalManifestSha256,
      baseline_manifest_sha256: baselineInfo.checksum,
      schema_capture_sha256: baseline.schemaCapture.sha256,
      schema_fingerprint_format: baseline.schemaCapture.fingerprintFormat,
      schema_fingerprint_sha256: baseline.schemaCapture.fingerprintSha256,
      target_project_ref: 'local-test',
      representation: 'one baseline marker; historical files are preserved and are not individually claimed as applied',
    },
  }];
  const columnNames = [
    ['id', 'bigint', 'int8', 'NO', 'YES'], ['version', 'text', 'text', 'NO', 'NO'],
    ['migration_name', 'text', 'text', 'NO', 'NO'], ['checksum', 'character', 'bpchar', 'NO', 'NO'],
    ['record_type', 'text', 'text', 'NO', 'NO'], ['applied_at', 'timestamp with time zone', 'timestamptz', 'NO', 'NO'],
    ['execution_time_ms', 'bigint', 'int8', 'NO', 'NO'], ['applied_by', 'name', 'name', 'NO', 'NO'],
    ['status', 'text', 'text', 'NO', 'NO'], ['details', 'jsonb', 'jsonb', 'NO', 'NO'],
  ];
  const constraintNames = [
    ['schema_migrations_checksum_format', 'c'], ['schema_migrations_execution_time_nonnegative', 'c'],
    ['schema_migrations_migration_name_unique', 'u'], ['schema_migrations_pkey', 'p'],
    ['schema_migrations_record_status', 'c'], ['schema_migrations_record_type_check', 'c'],
    ['schema_migrations_status_check', 'c'], ['schema_migrations_version_unique', 'u'],
  ];
  const queryLog = [];
  const client = {
    async query(sql, values = []) {
      queryLog.push(sql);
      if (sql.includes('to_regclass')) return { rows: [{ relation: 'hms.schema_migrations' }] };
      if (sql.includes('information_schema.columns')) return { rows: columnNames.map(([column_name, data_type, udt_name, is_nullable, is_identity]) => ({ column_name, data_type, udt_name, is_nullable, is_identity })) };
      if (sql.includes('FROM pg_constraint')) return { rows: constraintNames.map(([conname, contype]) => ({
        conname, contype, convalidated: true,
        definition: conname === 'schema_migrations_record_type_check'
          ? "CHECK ((record_type = ANY (ARRAY['baseline'::text, 'clean_install_seed'::text, 'migration'::text])))"
          : conname === 'schema_migrations_record_status'
            ? "CHECK (((record_type = 'baseline'::text AND status = 'baseline'::text) OR (record_type = 'migration'::text AND status = ANY (ARRAY['applied'::text, 'adopted'::text])) OR (record_type = 'clean_install_seed'::text AND status = 'applied'::text)))"
            : 'CHECK (true)',
      })) };
      if (sql.includes('FROM pg_indexes')) return { rows: [{ indexname: 'schema_migrations_one_baseline', indexdef: "CREATE UNIQUE INDEX schema_migrations_one_baseline ON hms.schema_migrations USING btree (record_type) WHERE (record_type = 'baseline'::text)" }] };
      if (sql.includes('FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace') && sql.includes('relrowsecurity')) return { rows: [{ relrowsecurity: false, relforcerowsecurity: false, policies: 0 }] };
      if (sql.includes('SELECT version, migration_name, checksum, record_type, status, details')) return { rows: [...rows] };
      if (/^\s*INSERT INTO hms\.schema_migrations/i.test(sql)) {
        rows.push({
          version: values[0], migration_name: values[1], checksum: values[2], record_type: 'migration',
          status: 'adopted', details: JSON.parse(values[3]), applied_at: null, execution_time_ms: 0,
        });
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  await assert.rejects(applyMigrations({ client, baselineInfo, migrations: [rbac] }), /adoption candidate/);
  assert.equal(queryLog.some((sql) => sql.includes(rbac.sql)), false, 'existing-target guard does not send RBAC SQL to the client');
  queryLog.length = 0;
  await adoptMigration({
    client,
    migration: rbac,
    migrations: [rbac],
    baselineInfo,
    evidenceReference: 'tests/reports/emergency-triage-admin-rbac-final-result.md',
    confirmation: rbac.version,
    postconditionVerified: true,
  });
  assert.equal(rows.at(-1).status, 'adopted');
  assert.equal(rows.at(-1).checksum, 'c22c245af71ccf76699f91972d7a33af09bb62c161521f4f5fec3bfda6028520');
  queryLog.length = 0;
  assert.deepEqual(await applyMigrations({ client, baselineInfo, migrations: [rbac] }), []);
  assert.equal(queryLog.some((sql) => sql.includes(rbac.sql)), false, 'adopted RBAC migration is not re-executed');
});

test('all 75 migration SQL files can run inside a runner-owned transaction without editing them', async () => {
  const names = (await readdir(path.join(root, 'database/migrations'))).filter((name) => name.endsWith('.sql')).sort();
  assert.equal(names.length, 75);
  for (const name of names) {
    const sql = await readFile(path.join(root, 'database/migrations', name), 'utf8');
    assert.ok(unwrapMigrationTransaction(sql).length > 0, `${name} retains a valid outer transaction wrapper`);
  }
});

test('baseline manifest checksum and approved capture checksum are enforced', async () => {
  const info = await readBaseline();
  assert.match(info.checksum, /^[a-f0-9]{64}$/);
  assert.equal(info.value.baseline.cutoffVersion, '20260929');
  assert.equal(info.value.baseline.schemaCapture.sha256, '462364891f099fc736464c13f195ba51870cec650211b9d62cb4539159f348f8');
});

test('migration ordering is deterministic by full version and filename', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hms-migration-order-'));
  try {
    await writeFile(path.join(dir, '20500102_second.sql'), 'BEGIN; SELECT 2; COMMIT;');
    await writeFile(path.join(dir, '20500101_zeta.sql'), 'BEGIN; SELECT 3; COMMIT;');
    await writeFile(path.join(dir, '20500101_alpha.sql'), 'BEGIN; SELECT 1; COMMIT;');
    const migrations = await discoverMigrations({ migrationDir: dir, baseline: { baseline: { cutoffVersion: '20491231' }, historicalMigrations: [] } });
    assert.deepEqual(migrations.map((item) => item.name), ['20500101_alpha.sql', '20500101_zeta.sql', '20500102_second.sql']);
    assert.deepEqual(migrations.map((item) => item.version), ['20500101_alpha', '20500101_zeta', '20500102_second']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('targeted actor-scope migration policy pins its checksum and 20261016 dependency', async () => {
  const baselineInfo = await readBaseline();
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const policies = await readTargetedMigrationPolicies();
  const migration = migrations.find((item) => item.version === '20261017_imaging_critical_follow_up_actor_scope');
  const policy = policies.find((item) => item.version === '20261017_imaging_critical_follow_up_actor_scope');
  assert.ok(migration);
  assert.ok(policy);
  assert.equal(policy.filename, migration.name);
  assert.equal(policy.sha256, migration.checksum);
  assert.equal(policy.allowOutOfOrder, true);
  assert.deepEqual(policy.dependsOn, ['20261016_imaging_critical_follow_up']);
  assert.deepEqual(policy.targetProjectRefs, ['local-test', 'urcwaqwiqsoiomqovxrf']);
  assert.deepEqual(policy.requiredUniqueIndexes, []);
  assert.deepEqual(policy.schemaPreconditions, [
    { schema: 'hms', table: 'imaging_critical_followups', columns: ['id', 'organization_id', 'created_by_user_id', 'updated_by_user_id', 'completed_by_user_id', 'resolved_by_user_id'] },
    { schema: 'hms', table: 'app_users', columns: ['id', 'status'] },
    { schema: 'hms', table: 'staff', columns: ['user_id', 'organization_id', 'employment_status'] },
  ]);
});

test('targeted Radiology follow-up policy pins the exact migration checksum and development target', async () => {
  const baselineInfo = await readBaseline();
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const policies = await readTargetedMigrationPolicies();
  const migration = migrations.find((item) => item.version === '20261016_imaging_critical_follow_up');
  const policy = policies.find((item) => item.version === '20261016_imaging_critical_follow_up');
  assert.ok(migration);
  assert.ok(policy);
  assert.equal(policy.filename, migration.name);
  assert.equal(policy.sha256, migration.checksum);
  assert.equal(policy.allowOutOfOrder, true);
  assert.deepEqual(policy.dependsOn, []);
  assert.deepEqual(policy.targetProjectRefs, ['urcwaqwiqsoiomqovxrf']);
  assert.deepEqual(policy.requiredUniqueIndexes.map(({ schema, table, columns }) => ({ schema, table, columns })), [
    { schema: 'hms', table: 'imaging_critical_events', columns: ['id'] },
    { schema: 'hms', table: 'organizations', columns: ['id'] },
    { schema: 'hms', table: 'imaging_reports', columns: ['id'] },
    { schema: 'hms', table: 'staff', columns: ['id'] },
    { schema: 'hms', table: 'app_users', columns: ['id'] },
    { schema: 'hms', table: 'permissions', columns: ['code'] },
  ]);
});

test('checksum is SHA-256 of exact bytes, and modified historical files fail closed', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hms-migration-checksum-'));
  try {
    const original = Buffer.from('BEGIN; SELECT 1; COMMIT;\r\n');
    await writeFile(path.join(dir, '20260925_old.sql'), original);
    const baseline = { baseline: { cutoffVersion: '20260929' }, historicalMigrations: [{ filename: '20260925_old.sql', version: '20260925_old', sha256: sha256(original), sizeBytes: original.length }] };
    assert.equal((await discoverMigrations({ migrationDir: dir, baseline })).length, 0);
    await writeFile(path.join(dir, '20260925_old.sql'), Buffer.from('BEGIN; SELECT 1; COMMIT;\n'));
    await assert.rejects(discoverMigrations({ migrationDir: dir, baseline }), /Historical migration was modified/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('discovery refuses unmanifested historical files and malformed migration names', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hms-migration-discovery-'));
  try {
    await writeFile(path.join(dir, '20260928_unreviewed.sql'), 'BEGIN; SELECT 1; COMMIT;');
    await assert.rejects(discoverMigrations({ migrationDir: dir, baseline: { baseline: { cutoffVersion: '20260929' }, historicalMigrations: [] } }), /Unmanifested pre-baseline/);
    await rm(path.join(dir, '20260928_unreviewed.sql'));
    await writeFile(path.join(dir, 'not-a-version.sql'), 'SELECT 1;');
    await assert.rejects(discoverMigrations({ migrationDir: dir, baseline: { baseline: { cutoffVersion: '20260929' }, historicalMigrations: [] } }), /filename does not follow/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('SQL wrapper extraction ignores comments, strings, identifiers and dollar-quoted bodies', () => {
  const source = `-- retained comment\nBEGIN;\nCREATE FUNCTION hms.x() RETURNS text LANGUAGE sql AS $$ SELECT '; COMMIT'; $$;\nSELECT 'BEGIN;';\nCOMMIT; -- trailing comment`;
  assert.equal(splitSqlStatements(source).length, 4);
  const body = unwrapMigrationTransaction(source);
  assert.match(body, /CREATE FUNCTION hms\.x/);
  assert.match(body, /SELECT 'BEGIN;'/);
  assert.doesNotMatch(body, /^\s*BEGIN\s*;/i);
  assert.doesNotMatch(body, /COMMIT;\s*-- trailing comment\s*$/i);
  const standardString = String.raw`BEGIN; SELECT 'value\'; SELECT 'second'; COMMIT;`;
  assert.equal(splitSqlStatements(standardString).length, 4, 'backslash does not escape quotes in standard strings');
  const escapeString = String.raw`BEGIN; SELECT E'value\';still one string;'; COMMIT;`;
  assert.equal(splitSqlStatements(escapeString).length, 3, 'backslash escapes quotes only in E strings');
});

test('runner refuses extra top-level transaction control statements', () => {
  assert.throws(() => unwrapMigrationTransaction('BEGIN; SELECT 1; COMMIT; COMMIT;'), MigrationRunnerError);
  assert.throws(() => unwrapMigrationTransaction('BEGIN; SELECT 1;'), /outer BEGIN.*COMMIT/);
});

test('environment parsing does not log or transform secret values', () => {
  const env = parseEnvFile('DATABASE_URL=postgresql://redacted\nQUOTED="value with spaces"\n# comment\nEMPTY=\n');
  assert.equal(env.get('DATABASE_URL'), 'postgresql://redacted');
  assert.equal(env.get('QUOTED'), 'value with spaces');
  assert.equal(env.get('EMPTY'), '');
});

test('target selection requires explicit identity and preserves strict remote TLS settings', async () => {
  const env = {
    DATABASE_URL: 'postgresql://postgres.projectabcdefghijklmnop@db.projectabcdefghijklmnop.supabase.co:5432/postgres',
    SUPABASE_URL: 'https://projectabcdefghijklmnop.supabase.co',
    DATABASE_CA_FILE: path.join(root, '.local-certs', 'prod-ca-2021.crt'),
  };
  const development = await resolveTarget({ mode: 'development', flags: new Map([['expected-project-ref', 'projectabcdefghijklmnop']]), processEnv: env, root: os.tmpdir() });
  assert.equal(development.expectedProjectRef, 'projectabcdefghijklmnop');
  assert.equal(development.options.ssl.rejectUnauthorized, true);
  assert.equal(development.options.ssl.servername, 'db.projectabcdefghijklmnop.supabase.co');
  assert.match(development.options.ssl.ca, /BEGIN CERTIFICATE/);
  await assert.rejects(resolveTarget({ mode: 'development', flags: new Map(), processEnv: env, root: os.tmpdir() }), /explicit --expected-project-ref/);
});

test('remote TLS downgrade and test targets outside loopback are refused', async () => {
  const badEnv = {
    DATABASE_URL: 'postgresql://postgres.projectabcdefghijklmnop@db.projectabcdefghijklmnop.supabase.co/postgres?sslmode=require',
    SUPABASE_URL: 'https://projectabcdefghijklmnop.supabase.co',
    DATABASE_CA_FILE: path.join(root, '.local-certs', 'prod-ca-2021.crt'),
  };
  await assert.rejects(resolveTarget({ mode: 'development', flags: new Map([['expected-project-ref', 'projectabcdefghijklmnop']]), processEnv: badEnv, root: os.tmpdir() }), /must not override the runner verified TLS/);
  const verifyFullEnv = { ...badEnv, DATABASE_URL: badEnv.DATABASE_URL.replace('sslmode=require', 'sslmode=verify-full') };
  await assert.rejects(resolveTarget({ mode: 'development', flags: new Map([['expected-project-ref', 'projectabcdefghijklmnop']]), processEnv: verifyFullEnv, root: os.tmpdir() }), /must not override the runner verified TLS/);
  await assert.rejects(resolveTarget({ mode: 'local-test', processEnv: { HMS_MIGRATION_TEST_DATABASE_URL: 'postgresql://db.example.invalid:5432/hms_migration_runner_test_1' } }), /loopback hostname/);
  const productionEnv = {
    DATABASE_URL: 'postgresql://postgres.projectabcdefghijklmnop@db.projectabcdefghijklmnop.supabase.co/postgres',
    SUPABASE_URL: 'https://projectabcdefghijklmnop.supabase.co',
    PRODUCTION_SUPABASE_URL: 'https://projectabcdefghijklmnop.supabase.co',
    DATABASE_CA_FILE: path.join(root, '.local-certs', 'prod-ca-2021.crt'),
  };
  await assert.rejects(resolveTarget({ mode: 'development', flags: new Map([['expected-project-ref', 'projectabcdefghijklmnop']]), processEnv: productionEnv, root: os.tmpdir() }), /matches the configured production target/);
  const mismatchedProductionEnv = {
    ...productionEnv,
    PRODUCTION_SUPABASE_URL: 'https://otherprojectabcdefghijkl.supabase.co',
    PRODUCTION_DATABASE_URL: 'postgresql://postgres.projectabcdefghijklmnop@db.projectabcdefghijklmnop.supabase.co:5432/postgres',
  };
  await assert.rejects(resolveTarget({ mode: 'development', flags: new Map([['expected-project-ref', 'projectabcdefghijklmnop']]), processEnv: mismatchedProductionEnv, root: os.tmpdir() }), /do not identify the same Supabase project/);
  const missingCaEnv = { ...productionEnv, PRODUCTION_SUPABASE_URL: 'https://otherprojectabcdefghijkl.supabase.co', DATABASE_CA_FILE: path.join(os.tmpdir(), 'hms-ca-certificate-that-does-not-exist.pem') };
  await assert.rejects(resolveTarget({ mode: 'development', flags: new Map([['expected-project-ref', 'projectabcdefghijklmnop']]), processEnv: missingCaEnv, root: os.tmpdir() }), /trusted CA file cannot be read/);
  await assert.rejects(resolveTarget({ mode: 'development', flags: new Map([['expected-project-ref', 'projectabcdefghijklmnop']]), processEnv: { ...productionEnv, DATABASE_URL: 'postgresql://postgres.otherprojectabcdefghijkl@aws-0-eu-west-1.pooler.supabase.com:5432/postgres' }, root: os.tmpdir() }), /do not match/);
  await assert.rejects(resolveTarget({ mode: 'development', flags: new Map([['expected-project-ref', 'projectabcdefghijklmnop']]), processEnv: { ...productionEnv, PRODUCTION_DATABASE_URL: 'postgresql://postgres.otherprojectabcdefghijkl@db.otherprojectabcdefghijkl.supabase.co/postgres' }, root: os.tmpdir() }), /do not identify the same Supabase project/);
  await assert.rejects(resolveTarget({ mode: 'development', flags: new Map([['expected-project-ref', 'projectabcdefghijklmnop']]), processEnv: { ...productionEnv, PGSSLMODE: 'disable' }, root: os.tmpdir() }), /PGSSLMODE must not override/);
  const noCaEnv = { ...productionEnv };
  delete noCaEnv.DATABASE_CA_FILE;
  delete noCaEnv.PRODUCTION_SUPABASE_URL;
  await assert.rejects(resolveTarget({ mode: 'development', flags: new Map([['expected-project-ref', 'projectabcdefghijklmnop']]), processEnv: noCaEnv, root: os.tmpdir() }), /trusted PostgreSQL CA certificate is required/);
});

test('verified client-side TLS socket is authoritative when pg_stat_ssl is false', async () => {
  const queryLog = [];
  const socket = { encrypted: true, authorized: true, authorizationError: null, getPeerCertificate: () => ({ raw: Buffer.from('verified-cert') }) };
  const client = {
    connection: { stream: socket },
    async query(sql) {
      queryLog.push(sql);
      if (sql.includes('SELECT current_database()')) return { rows: [{ database_name: 'postgres', database_user: 'postgres', current_schema: 'public', server_version: '17.6', transaction_read_only: 'on', server_address: '127.0.0.1', server_port: 5432 }] };
      return { rows: [] };
    },
  };
  const target = { kind: 'development', database: 'postgres', host: 'db.projectabcdefghijklmnop.supabase.co', options: { ssl: { rejectUnauthorized: true, servername: 'db.projectabcdefghijklmnop.supabase.co', ca: '-----BEGIN CERTIFICATE-----trusted-----END CERTIFICATE-----' } } };
  const identity = await verifyDatabaseIdentity(client, target);
  assert.equal(identity.tls, 'verified by the Node PostgreSQL client (CA and hostname)');
  assert.equal(identity.transactionReadOnly, 'on');
  assert.ok(queryLog.includes('BEGIN TRANSACTION READ ONLY'));
  assert.ok(queryLog.includes('ROLLBACK'));
  assert.ok(queryLog.every((sql) => !sql.includes('pg_stat_ssl')));
});

test('unverified or downgraded PostgreSQL TLS fails closed', async () => {
  const rowClient = (stream) => ({
    connection: { stream },
    async query(sql) {
      if (sql.includes('SELECT current_database()')) return { rows: [{ database_name: 'postgres', database_user: 'postgres', server_version: '17.6', transaction_read_only: 'on', server_address: '127.0.0.1', server_port: 5432 }] };
      return { rows: [] };
    },
  });
  const target = { kind: 'development', database: 'postgres', host: 'db.projectabcdefghijklmnop.supabase.co', options: { ssl: { rejectUnauthorized: true, servername: 'db.projectabcdefghijklmnop.supabase.co', ca: '-----BEGIN CERTIFICATE-----trusted-----END CERTIFICATE-----' } } };
  for (const stream of [
    { encrypted: false, authorized: true, authorizationError: null, getPeerCertificate: () => ({ raw: Buffer.from('x') }) },
    { encrypted: true, authorized: false, authorizationError: 'untrusted', getPeerCertificate: () => ({ raw: Buffer.from('x') }) },
    { encrypted: true, authorized: true, authorizationError: 'hostname mismatch', getPeerCertificate: () => ({ raw: Buffer.from('x') }) },
    { encrypted: true, authorized: true, authorizationError: null, getPeerCertificate: () => ({}) },
  ]) await assert.rejects(verifyDatabaseIdentity(rowClient(stream), target), /TLS socket|peer certificate/);
  await assert.rejects(verifyDatabaseIdentity(rowClient({ encrypted: true, authorized: true, getPeerCertificate: () => ({ raw: Buffer.from('x') }) }), { ...target, options: { ssl: { ...target.options.ssl, rejectUnauthorized: false } } }), /strict TLS/);
});

test('runner source contains no connection string, token, password, or organization/user UUID literal', async () => {
  const source = await readFile(path.join(root, 'scripts/hms-migration-runner.mjs'), 'utf8');
  assert.doesNotMatch(source, /postgres(?:ql)?:\/\/[^\s"']+:[^\s"']+@/i);
  assert.doesNotMatch(source, /eyJ[a-zA-Z0-9_-]{20,}\./);
  assert.doesNotMatch(source, /password\s*[:=]\s*['"][^'"]+/i);
  assert.doesNotMatch(source, /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i);
  const files = await readFile(path.join(root, 'database/hms-migration-baseline.json'), 'utf8');
  assert.doesNotMatch(files, /postgres(?:ql)?:\/\/[^\s"']+:[^\s"']+@/i);
});

const laboratoryCompletionVersion = '20261012_laboratory_order_completion_rbac';
const laboratoryCompletionProjectRef = 'urcwaqwiqsoiomqovxrf';

function targetedIdentity(projectRef = laboratoryCompletionProjectRef) {
  return {
    database: 'postgres',
    user: 'postgres',
    serverVersion: '17.6',
    serverAddress: '127.0.0.1',
    serverPort: 5432,
    tls: 'verified test identity',
    projectRef,
    transactionReadOnly: 'on',
  };
}

function targetedDevelopmentTarget(projectRef = laboratoryCompletionProjectRef) {
  return {
    kind: 'development',
    expectedProjectRef: projectRef,
    apiRef: projectRef,
    host: 'aws-0-eu-central-1.pooler.supabase.com',
    port: 5432,
    database: 'postgres',
    options: {},
  };
}

async function targetedRunnerFixture({ initialRows = [], missingTable = null, missingColumns = {}, missingUniqueIndexes = [], failOnMigration = false } = {}) {
  const baselineInfo = await readBaseline();
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const policies = await readTargetedMigrationPolicies();
  const selected = migrations.find((item) => item.version === laboratoryCompletionVersion);
  const baseline = baselineInfo.value.baseline;
  const rows = [{
    version: `baseline:${baseline.version}`,
    migration_name: `baseline:${baseline.version}`,
    checksum: baselineInfo.checksum,
    record_type: 'baseline',
    status: 'baseline',
    applied_at: null,
    execution_time_ms: 0,
    details: {
      baseline_version: baseline.version,
      cutoff_version: baseline.cutoffVersion,
      historical_migration_count: baseline.historicalMigrationCount,
      historical_manifest_sha256: baseline.historicalManifestSha256,
      baseline_manifest_sha256: baselineInfo.checksum,
      schema_capture_sha256: baseline.schemaCapture.sha256,
      schema_fingerprint_format: baseline.schemaCapture.fingerprintFormat,
      schema_fingerprint_sha256: baseline.schemaCapture.fingerprintSha256,
      target_project_ref: laboratoryCompletionProjectRef,
      representation: 'one baseline marker; historical files are preserved and are not individually claimed as applied',
    },
  }, ...initialRows];
  const queryLog = [];
  const executedSql = [];
  const columns = [
    ['id', 'bigint', 'int8', 'NO', 'YES'], ['version', 'text', 'text', 'NO', 'NO'],
    ['migration_name', 'text', 'text', 'NO', 'NO'], ['checksum', 'character', 'bpchar', 'NO', 'NO'],
    ['record_type', 'text', 'text', 'NO', 'NO'], ['applied_at', 'timestamp with time zone', 'timestamptz', 'NO', 'NO'],
    ['execution_time_ms', 'bigint', 'int8', 'NO', 'NO'], ['applied_by', 'name', 'name', 'NO', 'NO'],
    ['status', 'text', 'text', 'NO', 'NO'], ['details', 'jsonb', 'jsonb', 'NO', 'NO'],
  ];
  const constraints = [
    ['schema_migrations_checksum_format', 'c'], ['schema_migrations_execution_time_nonnegative', 'c'],
    ['schema_migrations_migration_name_unique', 'u'], ['schema_migrations_pkey', 'p'],
    ['schema_migrations_record_status', 'c'], ['schema_migrations_record_type_check', 'c'],
    ['schema_migrations_status_check', 'c'], ['schema_migrations_version_unique', 'u'],
  ];
  const client = {
    async connect() {},
    async end() {},
    async query(sql, values = []) {
      queryLog.push(sql);
      if (/pg_advisory_lock\(/.test(sql)) return { rows: [{ pg_advisory_lock: null }] };
      if (/pg_advisory_unlock\(/.test(sql)) return { rows: [{ pg_advisory_unlock: true }] };
      if (sql.includes('to_regclass')) return { rows: [{ relation: 'hms.schema_migrations' }] };
      if (sql.includes('FROM information_schema.tables')) {
        const exists = values[1] !== missingTable;
        return { rows: exists ? [{ table_type: 'BASE TABLE' }] : [] };
      }
      if (sql.includes('FROM information_schema.columns')) {
        if (values[1] === 'schema_migrations') {
          return { rows: columns.map(([column_name, data_type, udt_name, is_nullable, is_identity]) => ({ column_name, data_type, udt_name, is_nullable, is_identity })) };
        }
        const policy = policies.find((item) => item.version === laboratoryCompletionVersion);
        const object = policy.schemaPreconditions.find((item) => item.table === values[1]);
        const absent = new Set(missingColumns[values[1]] ?? []);
        return { rows: object.columns.filter((column) => !absent.has(column)).map((column_name) => ({ column_name })) };
      }
      if (sql.includes('FROM pg_constraint')) {
        return { rows: constraints.map(([conname, contype]) => ({
          conname,
          contype,
          convalidated: true,
          definition: conname === 'schema_migrations_record_type_check'
            ? "CHECK ((record_type = ANY (ARRAY['baseline'::text, 'clean_install_seed'::text, 'migration'::text])))"
            : conname === 'schema_migrations_record_status'
              ? "CHECK (((record_type = 'baseline'::text AND status = 'baseline'::text) OR (record_type = 'migration'::text AND status = ANY (ARRAY['applied'::text, 'adopted'::text])) OR (record_type = 'clean_install_seed'::text AND status = 'applied'::text)))"
              : 'CHECK (true)',
        })) };
      }
      if (sql.includes('FROM pg_indexes')) {
        return { rows: [{ indexname: 'schema_migrations_one_baseline', indexdef: "CREATE UNIQUE INDEX schema_migrations_one_baseline ON hms.schema_migrations USING btree (record_type) WHERE (record_type = 'baseline'::text)" }] };
      }
      if (sql.includes('FROM pg_index i')) {
        const indexKey = values[1] === 'permissions' ? 'permissions(code)' : 'role_permissions(role_id,permission_id)';
        if (missingUniqueIndexes.includes(indexKey)) return { rows: [] };
        const indexColumns = values[1] === 'permissions' ? ['code'] : ['role_id', 'permission_id'];
        return { rows: [{ is_unique: true, is_valid: true, is_ready: true, is_non_partial: true, columns: indexColumns }] };
      }
      if (sql.includes('relrowsecurity')) return { rows: [{ relrowsecurity: false, relforcerowsecurity: false, policies: 0 }] };
      if (sql.includes('SELECT version, migration_name, checksum, record_type, status, details')) return { rows: [...rows] };
      if (/^\s*INSERT INTO hms\.schema_migrations/i.test(sql)) {
        rows.push({
          version: values[0], migration_name: values[1], checksum: values[2], record_type: 'migration',
          status: 'applied', details: {}, applied_at: null, execution_time_ms: values[3] ?? 0,
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('CREATE TEMP TABLE laboratory_order_completion')) {
        executedSql.push(sql);
        if (failOnMigration) {
          const error = new Error('synthetic targeted SQL failure');
          error.code = 'XX001';
          throw error;
        }
        return { rows: [], rowCount: 0 };
      }
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql === 'BEGIN TRANSACTION READ ONLY') {
        return { rows: [], rowCount: 0 };
      }
      executedSql.push(sql);
      return { rows: [], rowCount: 0 };
    },
  };
  return { baselineInfo, migrations, policies, selected, rows, queryLog, executedSql, client };
}

test('targeted policy pins Laboratory RBAC SQL, project, dependencies, and every persistent table/column precondition', async () => {
  const { selected, policies } = await targetedRunnerFixture();
  const policy = policies.find((item) => item.version === laboratoryCompletionVersion);
  assert.ok(selected);
  assert.equal(policy.filename, selected.name);
  assert.equal(policy.sha256, selected.checksum);
  assert.deepEqual(policy.dependsOn, [], 'this SQL has no dependency on a pending forward migration');
  assert.deepEqual(policy.targetProjectRefs, [laboratoryCompletionProjectRef]);
  assert.deepEqual(policy.requiredUniqueIndexes, [
    { schema: 'hms', table: 'permissions', columns: ['code'] },
    { schema: 'hms', table: 'role_permissions', columns: ['role_id', 'permission_id'] },
  ]);
  assert.deepEqual(policy.schemaPreconditions.map(({ schema, table }) => `${schema}.${table}`), [
    'hms.organizations', 'hms.roles', 'hms.permissions', 'hms.role_permissions', 'hms.user_roles',
  ]);
  const sql = selected.sql;
  const touchedTables = [...new Set([...sql.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+hms\.([a-z_][a-z0-9_]*)/gi)].map((match) => `hms.${match[1]}`))].sort();
  assert.deepEqual(touchedTables, policy.schemaPreconditions.map(({ schema, table }) => `${schema}.${table}`).sort());
  for (const object of policy.schemaPreconditions) {
    assert.match(sql, new RegExp(`hms\\.${object.table}\\b`, 'i'), `${object.schema}.${object.table} is used by the migration`);
    for (const column of object.columns) {
      assert.match(sql, new RegExp(`\\b${column}\\b`, 'i'), `${object.schema}.${object.table}.${column} is preflighted`);
    }
  }
  assert.match(sql, /ON\s+CONFLICT\s*\(\s*code\s*\)/i);
  assert.match(sql, /ON\s+CONFLICT\s*\(\s*role_id\s*,\s*permission_id\s*\)/i);
});

test('targeted selector rejects missing migrations, unapproved targets, wrong projects, and checksum drift before taking a lock', async () => {
  const fixture = await targetedRunnerFixture();
  await assert.rejects(applyMigrations({
    client: fixture.client, baselineInfo: fixture.baselineInfo, migrations: fixture.migrations,
    onlyVersion: '20261099_missing_migration',
    target: targetedDevelopmentTarget(), identity: targetedIdentity(),
  }), /missing or ambiguous/);
  await assert.rejects(applyMigrations({
    client: fixture.client, baselineInfo: fixture.baselineInfo, migrations: fixture.migrations,
    onlyVersion: laboratoryCompletionVersion,
    target: { kind: 'production', expectedProjectRef: laboratoryCompletionProjectRef }, identity: targetedIdentity(),
  }), /only for verified development or disposable local-test/);
  await assert.rejects(applyMigrations({
    client: fixture.client, baselineInfo: fixture.baselineInfo, migrations: fixture.migrations,
    onlyVersion: laboratoryCompletionVersion,
    target: targetedDevelopmentTarget('wrongprojectabcdefghijkl'), identity: targetedIdentity('wrongprojectabcdefghijkl'),
  }), /not approved for targeted execution/);
  await assert.rejects(applyMigrations({
    client: fixture.client, baselineInfo: fixture.baselineInfo, migrations: fixture.migrations,
    onlyVersion: laboratoryCompletionVersion,
    target: targetedDevelopmentTarget(), identity: targetedIdentity('wrongprojectabcdefghijkl'),
  }), /verified database identity does not match/);
  const checksumMismatchMigrations = fixture.migrations.map((migration) => migration.version === laboratoryCompletionVersion
    ? { ...migration, checksum: 'f'.repeat(64) }
    : migration);
  await assert.rejects(applyMigrations({
    client: fixture.client, baselineInfo: fixture.baselineInfo, migrations: checksumMismatchMigrations,
    onlyVersion: laboratoryCompletionVersion,
    target: targetedDevelopmentTarget(), identity: targetedIdentity(),
  }), /checksum or filename does not match/);
  const policyDir = await mkdtemp(path.join(os.tmpdir(), 'hms-targeted-policy-'));
  try {
    const manifest = JSON.parse(await readFile(path.join(root, 'database/migration-out-of-order-policy.json'), 'utf8'));
    manifest.policies[0].allowOutOfOrder = false;
    const policyFile = path.join(policyDir, 'policy.json');
    await writeFile(policyFile, JSON.stringify(manifest));
    await assert.rejects(readTargetedMigrationPolicies(policyFile), /does not explicitly approve out-of-order execution/);
  } finally { await rm(policyDir, { recursive: true, force: true }); }
  assert.equal(fixture.queryLog.some((query) => query.includes('pg_advisory_lock')), false, 'invalid selections are rejected before acquiring a database lock');
});

test('targeted execution rejects already-applied, adoption-required, and inconsistent ledger states', async () => {
  const base = await targetedRunnerFixture();
  const applied = await targetedRunnerFixture({ initialRows: [{
    version: base.selected.version, migration_name: base.selected.name, checksum: base.selected.checksum,
    record_type: 'migration', status: 'applied', details: {}, applied_at: null, execution_time_ms: 1,
  }] });
  await assert.rejects(applyMigrations({
    client: applied.client, baselineInfo: applied.baselineInfo, migrations: applied.migrations,
    onlyVersion: laboratoryCompletionVersion,
    target: targetedDevelopmentTarget(), identity: targetedIdentity(),
  }), /not pending \(applied\)/);
  assert.equal(applied.executedSql.length, 0);

  const checksumMismatch = await targetedRunnerFixture({ initialRows: [{
    version: base.selected.version, migration_name: base.selected.name, checksum: 'e'.repeat(64),
    record_type: 'migration', status: 'applied', details: {}, applied_at: null, execution_time_ms: 1,
  }] });
  await assert.rejects(applyMigrations({
    client: checksumMismatch.client, baselineInfo: checksumMismatch.baselineInfo, migrations: checksumMismatch.migrations,
    onlyVersion: laboratoryCompletionVersion,
    target: targetedDevelopmentTarget(), identity: targetedIdentity(),
  }), /Applied operation checksum mismatch/);
  assert.equal(checksumMismatch.executedSql.length, 0);

  const adoptionInfo = structuredClone(base.baselineInfo);
  adoptionInfo.value.postBaselineAdoptionCandidates = [{
    version: base.selected.version, filename: base.selected.name, sha256: base.selected.checksum,
    evidenceReport: 'reviewed-evidence.md',
  }];
  const adoption = await targetedRunnerFixture();
  adoption.baselineInfo.value.postBaselineAdoptionCandidates = adoptionInfo.value.postBaselineAdoptionCandidates;
  await assert.rejects(applyMigrations({
    client: adoption.client, baselineInfo: adoption.baselineInfo, migrations: adoption.migrations,
    onlyVersion: laboratoryCompletionVersion,
    target: targetedDevelopmentTarget(), identity: targetedIdentity(),
  }), /not pending \(adoption-required\)/);

  const inconsistent = await targetedRunnerFixture({ initialRows: [{
    version: base.selected.version, migration_name: base.selected.name, checksum: base.selected.checksum,
    record_type: 'migration', status: 'failed', details: {}, applied_at: null, execution_time_ms: 1,
  }] });
  await assert.rejects(applyMigrations({
    client: inconsistent.client, baselineInfo: inconsistent.baselineInfo, migrations: inconsistent.migrations,
    onlyVersion: laboratoryCompletionVersion,
    target: targetedDevelopmentTarget(), identity: targetedIdentity(),
  }), /non-success status/);
  assert.equal(inconsistent.executedSql.length, 0);
});

test('targeted execution rejects unapplied declared dependencies and missing live schema preconditions', async () => {
  const dependency = await targetedRunnerFixture();
  const dependencyPolicy = dependency.policies.find((policy) => policy.version === laboratoryCompletionVersion);
  const pendingState = {
    exists: true,
    baseline: {},
    migrationStates: dependency.migrations.map((migration) => ({ ...migration, state: 'pending' })),
  };
  assert.throws(() => assertTargetedMigrationState({
    state: pendingState,
    policy: { ...dependencyPolicy, dependsOn: ['20261011_laboratory_service_request_admin_rbac'] },
  }), /prerequisite is not successfully recorded/);

  const missingColumn = await targetedRunnerFixture({ missingColumns: { user_roles: ['ends_at'] } });
  await assert.rejects(applyMigrations({
    client: missingColumn.client, baselineInfo: missingColumn.baselineInfo, migrations: missingColumn.migrations,
    onlyVersion: laboratoryCompletionVersion,
    target: targetedDevelopmentTarget(), identity: targetedIdentity(),
  }), (error) => {
    assert.match(error.message, /Targeted migration precondition or SQL failed and was rolled back/);
    assert.match(error.cause.message, /missing required column.*ends_at/);
    return true;
  });
  assert.equal(missingColumn.executedSql.length, 0);
  assert.ok(missingColumn.queryLog.includes('ROLLBACK'));

  const missingUniqueIndex = await targetedRunnerFixture({ missingUniqueIndexes: ['permissions(code)'] });
  await assert.rejects(applyMigrations({
    client: missingUniqueIndex.client, baselineInfo: missingUniqueIndex.baselineInfo, migrations: missingUniqueIndex.migrations,
    onlyVersion: laboratoryCompletionVersion,
    target: targetedDevelopmentTarget(), identity: targetedIdentity(),
  }), (error) => {
    assert.match(error.message, /precondition or SQL failed and was rolled back/);
    assert.match(error.cause.message, /no valid non-partial unique index.*permissions\(code\)/);
    return true;
  });
  assert.equal(missingUniqueIndex.executedSql.length, 0);
});

test('targeted execution commits and records exactly one migration while skipped migrations remain pending', async () => {
  const fixture = await targetedRunnerFixture();
  const completed = await applyMigrations({
    client: fixture.client, baselineInfo: fixture.baselineInfo, migrations: fixture.migrations,
    onlyVersion: laboratoryCompletionVersion,
    target: targetedDevelopmentTarget(), identity: targetedIdentity(), targetProjectRef: laboratoryCompletionProjectRef,
  });
  assert.deepEqual(completed, [fixture.selected.name]);
  assert.equal(fixture.executedSql.length, 1);
  assert.equal(fixture.rows.filter((row) => row.record_type === 'migration').length, 1);
  assert.equal(fixture.rows.at(-1).version, laboratoryCompletionVersion);
  assert.equal(fixture.rows.at(-1).status, 'applied');
  assert.ok(fixture.queryLog.includes('COMMIT'));
  assert.ok(fixture.queryLog.some((query) => query.includes('pg_advisory_lock')));
  assert.ok(fixture.queryLog.some((query) => query.includes('pg_advisory_unlock')));
  const state = await readLedgerState(fixture.client, fixture.baselineInfo, fixture.migrations, laboratoryCompletionProjectRef);
  assert.equal(state.migrationStates.find((item) => item.version === laboratoryCompletionVersion).state, 'applied');
  assert.equal(state.migrationStates.filter((item) => !item.cleanInstallOnly && item.state === 'pending').length, fixture.migrations.length - 2);
});

test('targeted SQL failure rolls back the migration transaction and always releases the advisory lock', async () => {
  const fixture = await targetedRunnerFixture({ failOnMigration: true });
  await assert.rejects(applyMigrations({
    client: fixture.client, baselineInfo: fixture.baselineInfo, migrations: fixture.migrations,
    onlyVersion: laboratoryCompletionVersion,
    target: targetedDevelopmentTarget(), identity: targetedIdentity(),
  }), (error) => {
    assert.match(error.message, /precondition or SQL failed and was rolled back/);
    assert.equal(error.cause.code, 'XX001');
    return true;
  });
  assert.equal(fixture.rows.filter((row) => row.record_type === 'migration').length, 0);
  assert.ok(fixture.queryLog.includes('ROLLBACK'));
  assert.ok(fixture.queryLog.some((query) => query.includes('pg_advisory_lock')));
  assert.ok(fixture.queryLog.some((query) => query.includes('pg_advisory_unlock')));
});

test('targeted dry-run names exactly one migration and verifies safety without writing', async () => {
  const fixture = await targetedRunnerFixture();
  const output = [];
  const savedLog = console.log;
  console.log = (line) => output.push(line);
  try {
    assert.equal(await runCli([
      'dry-run', '--target=development', `--expected-project-ref=${laboratoryCompletionProjectRef}`,
      `--only=${laboratoryCompletionVersion}`,
    ], {
      resolveTarget: async () => targetedDevelopmentTarget(),
      readBaseline: async () => fixture.baselineInfo,
      discoverMigrations: async () => fixture.migrations,
      discoverCleanInstallSeeds: async () => ({ seeds: [] }),
      readTargetedMigrationPolicies: async () => fixture.policies,
      verifyDatabaseIdentity: async () => targetedIdentity(),
      client: fixture.client,
    }), 0);
  } finally { console.log = savedLog; }
  assert.ok(output.some((line) => line.includes(`Explicitly selected migration: ${fixture.selected.name}`)));
  assert.ok(output.some((line) => line.includes(`only ${fixture.selected.name} would execute`)));
  assert.ok(output.some((line) => line.includes('other pending migration(s) would remain pending')));
  assert.equal(fixture.executedSql.length, 0);
  assert.equal(fixture.rows.filter((row) => row.record_type === 'migration').length, 0);
  assert.ok(fixture.queryLog.includes('BEGIN TRANSACTION READ ONLY'));
  assert.ok(fixture.queryLog.includes('ROLLBACK'));
});

test('normal migration execution still applies all pending migrations in order when --only is absent', async () => {
  const fixture = await targetedRunnerFixture();
  const baselineInfo = structuredClone(fixture.baselineInfo);
  baselineInfo.value.postBaselineAdoptionCandidates = [];
  const migrations = [
    { version: '20500101_first', name: '20500101_first.sql', checksum: sha256(Buffer.from('BEGIN; SELECT 1; COMMIT;')), bytes: Buffer.from('BEGIN; SELECT 1; COMMIT;'), sql: 'BEGIN; SELECT 1; COMMIT;' },
    { version: '20500102_second', name: '20500102_second.sql', checksum: sha256(Buffer.from('BEGIN; SELECT 2; COMMIT;')), bytes: Buffer.from('BEGIN; SELECT 2; COMMIT;'), sql: 'BEGIN; SELECT 2; COMMIT;' },
  ];
  const completed = await applyMigrations({ client: fixture.client, baselineInfo, migrations, targetProjectRef: laboratoryCompletionProjectRef });
  assert.deepEqual(completed, ['20500101_first.sql', '20500102_second.sql']);
  assert.equal(fixture.rows.filter((row) => row.record_type === 'migration').length, 2);
  assert.equal(fixture.executedSql.length, 2);
});

test('--only is rejected on production and on commands other than migrate or dry-run', async () => {
  await assert.rejects(runCli([
    'migrate', '--target=production', `--only=${laboratoryCompletionVersion}`,
  ]), /production targets are refused/);
  await assert.rejects(runCli([
    'status', '--target=development', `--only=${laboratoryCompletionVersion}`,
  ]), /supported only with the migrate and dry-run/);
});

test('ledger RLS: allowed only when not forced, no policies, and the runner bypasses it (owner or superuser)', async () => {
  const columns = [
    ['id', 'bigint', 'int8', 'NO', 'YES'], ['version', 'text', 'text', 'NO', 'NO'],
    ['migration_name', 'text', 'text', 'NO', 'NO'], ['checksum', 'character', 'bpchar', 'NO', 'NO'],
    ['record_type', 'text', 'text', 'NO', 'NO'], ['applied_at', 'timestamp with time zone', 'timestamptz', 'NO', 'NO'],
    ['execution_time_ms', 'bigint', 'int8', 'NO', 'NO'], ['applied_by', 'name', 'name', 'NO', 'NO'],
    ['status', 'text', 'text', 'NO', 'NO'], ['details', 'jsonb', 'jsonb', 'NO', 'NO'],
  ];
  const constraints = [
    ['schema_migrations_checksum_format', 'c'], ['schema_migrations_execution_time_nonnegative', 'c'],
    ['schema_migrations_migration_name_unique', 'u'], ['schema_migrations_pkey', 'p'],
    ['schema_migrations_record_status', 'c'], ['schema_migrations_record_type_check', 'c'],
    ['schema_migrations_status_check', 'c'], ['schema_migrations_version_unique', 'u'],
  ];
  const client = (rls) => ({ async query(sql) {
    if (sql.includes('information_schema.columns')) return { rows: columns.map(([column_name, data_type, udt_name, is_nullable, is_identity]) => ({ column_name, data_type, udt_name, is_nullable, is_identity })) };
    if (sql.includes('FROM pg_constraint')) return { rows: constraints.map(([conname, contype]) => ({ conname, contype, convalidated: true,
      definition: conname === 'schema_migrations_record_type_check' ? "CHECK ((record_type = ANY (ARRAY['baseline'::text, 'migration'::text])))" : 'CHECK (true)' })) };
    if (sql.includes('FROM pg_indexes')) return { rows: [{ indexname: 'schema_migrations_one_baseline', indexdef: "CREATE UNIQUE INDEX schema_migrations_one_baseline ON hms.schema_migrations USING btree (record_type) WHERE (record_type = 'baseline'::text)" }] };
    if (sql.includes('relrowsecurity')) return { rows: [rls] };
    return { rows: [] };
  } });
  assert.equal(await verifyLedgerShape(client({ relrowsecurity: false, relforcerowsecurity: false, policies: 0, runner_bypasses_rls: false })), true);
  assert.equal(await verifyLedgerShape(client({ relrowsecurity: true, relforcerowsecurity: false, policies: 0, runner_bypasses_rls: true })), true);
  await assert.rejects(verifyLedgerShape(client({ relrowsecurity: true, relforcerowsecurity: false, policies: 0, runner_bypasses_rls: false })), /must not hide ledger rows/);
  await assert.rejects(verifyLedgerShape(client({ relrowsecurity: true, relforcerowsecurity: true, policies: 0, runner_bypasses_rls: true })), /forced RLS/);
  await assert.rejects(verifyLedgerShape(client({ relrowsecurity: true, relforcerowsecurity: false, policies: 1, runner_bypasses_rls: true })), /policies/);
});
