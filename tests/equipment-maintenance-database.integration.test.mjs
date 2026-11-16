import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  applyMigrations, discoverCleanInstallSeeds, discoverMigrations, readBaseline,
  recordCleanInstallBaseline, sha256,
} from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

const configured = Boolean(process.env.HMS_MIGRATION_TEST_PROVISIONING_URL);
const ids = {
  orgA: '00000000-0000-4000-8000-000000001101', orgB: '00000000-0000-4000-8000-000000001102',
  facilityA: '00000000-0000-4000-8000-000000001201', facilityB: '00000000-0000-4000-8000-000000001202',
  departmentA: '00000000-0000-4000-8000-000000001301', departmentB: '00000000-0000-4000-8000-000000001302',
  appReporter: '00000000-0000-4000-8000-000000001401', appTech: '00000000-0000-4000-8000-000000001402',
  appVerifier: '00000000-0000-4000-8000-000000001403', appOther: '00000000-0000-4000-8000-000000001404',
  authReporter: '00000000-0000-4000-8000-000000001501', authTech: '00000000-0000-4000-8000-000000001502',
  authVerifier: '00000000-0000-4000-8000-000000001503', authOther: '00000000-0000-4000-8000-000000001504',
  staffReporter: '00000000-0000-4000-8000-000000001601', staffTech: '00000000-0000-4000-8000-000000001602',
  staffVerifier: '00000000-0000-4000-8000-000000001603', staffOther: '00000000-0000-4000-8000-000000001604',
};

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) throw new Error('Unsupported psql directive in approved schema artifact.');
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

test('Equipment maintenance service executes a PostgreSQL work-order, verification, rework and return-to-service workflow', {
  skip: !configured && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const seedInfo = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${seedInfo.manifest.baseline.schemaArtifact}`, import.meta.url));
  assert.equal(sha256(artifact), seedInfo.manifest.baseline.schemaArtifactSha256);

  const replay = await withDisposablePostgres({ action: async ({ client, targetUrl, target, runId, adminIdentity }) => {
    assert.match(adminIdentity.serverVersion, /^17\./, 'workflow runs against local PostgreSQL 17');
    const previousDatabaseUrl = process.env.DATABASE_URL;
    let pool;
    try {
      await client.query('BEGIN');
      try { await client.query(stripPgDumpClientDirectives(artifact.toString('utf8'))); await client.query('COMMIT'); }
      catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
      await recordCleanInstallBaseline({ client, baselineInfo, target, cleanInstallSeeds: seedInfo.seeds, provisionerRunId: runId });
      await applyMigrations({ client, baselineInfo, migrations, cleanInstallSeeds: seedInfo.seeds, targetProjectRef: 'local-test' });

      await client.query(`INSERT INTO hms.organizations(id,name,timezone) VALUES($1::uuid,'Equipment Test A','Africa/Nairobi'),($2::uuid,'Equipment Test B','Africa/Nairobi')`, [ids.orgA, ids.orgB]);
      await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name) VALUES($1::uuid,$2::uuid,'EQA','Equipment facility A'),($3::uuid,$4::uuid,'EQB','Equipment facility B')`, [ids.facilityA, ids.orgA, ids.facilityB, ids.orgB]);
      await client.query(`INSERT INTO hms.departments(id,facility_id,code,name) VALUES($1::uuid,$2::uuid,'MAINT','Maintenance A'),($3::uuid,$4::uuid,'MAINT','Maintenance B')`, [ids.departmentA, ids.facilityA, ids.departmentB, ids.facilityB]);
      await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES
        ($1::uuid,$2::uuid,'eq-reporter','active'),($3::uuid,$4::uuid,'eq-tech','active'),
        ($5::uuid,$6::uuid,'eq-verifier','active'),($7::uuid,$8::uuid,'eq-other','active')`,
      [ids.appReporter, ids.authReporter, ids.appTech, ids.authTech, ids.appVerifier, ids.authVerifier, ids.appOther, ids.authOther]);
      await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,first_name,last_name,employment_status) VALUES
        ($1::uuid,$2::uuid,$3::uuid,'Report','Actor','active'),($4::uuid,$2::uuid,$5::uuid,'Test','Technician','active'),
        ($6::uuid,$2::uuid,$7::uuid,'Test','Verifier','active'),($8::uuid,$9::uuid,$10::uuid,'Other','Tenant','active')`,
      [ids.staffReporter, ids.orgA, ids.appReporter, ids.staffTech, ids.appTech, ids.staffVerifier, ids.appVerifier, ids.staffOther, ids.orgB, ids.appOther]);
      await client.query(`INSERT INTO hms.staff_department_assignments(staff_id,department_id,starts_at,active,is_primary)
        VALUES($1::uuid,$3::uuid,'2020-01-01',true,true),($2::uuid,$3::uuid,'2020-01-01',true,true),($4::uuid,$5::uuid,'2020-01-01',true,true)`,
      [ids.staffTech, ids.staffVerifier, ids.departmentA, ids.staffOther, ids.departmentB]);

      process.env.DATABASE_URL = targetUrl;
      const database = await import('../src/lib/database.ts');
      pool = database.pool;
      const service = await import('../src/modules/equipment-maintenance/equipment-maintenance.service.ts');
      const reporter = { organizationId: ids.orgA, userId: ids.authReporter };
      const technician = { organizationId: ids.orgA, userId: ids.authTech };
      const verifier = { organizationId: ids.orgA, userId: ids.authVerifier };
      const otherTenant = { organizationId: ids.orgB, userId: ids.authOther };

      const registration = { facilityId: ids.facilityA, departmentId: ids.departmentA, assetNumber: 'EQ-TEST-001', assetType: 'test equipment', name: 'Synthetic test equipment' };
      const asset = await service.registerEquipment(reporter, registration, 'eq-register-0001');
      const repeatedAsset = await service.registerEquipment(reporter, registration, 'eq-register-0001');
      assert.equal(repeatedAsset.id, asset.id, 'registration retry replays the original equipment record');
      await assert.rejects(service.registerEquipment(reporter, { ...registration, name: 'Different payload' }, 'eq-register-0001'), { statusCode: 409 });
      const registeredActor = await client.query('SELECT created_by_staff_id FROM hms.assets WHERE id=$1::uuid', [asset.id]);
      assert.equal(registeredActor.rows[0].created_by_staff_id, ids.staffReporter, 'equipment creator is resolved from authenticated actor mapping');
      const commissioning = await service.equipmentAction(reporter, asset.id, 'begin_commissioning', { expectedVersion: 1 }, 'eq-commission-0001');
      const inService = await service.equipmentAction(reporter, asset.id, 'activate', { expectedVersion: commissioning.version, evidence: 'synthetic commissioning evidence' }, 'eq-activate-0001');
      assert.equal(inService.lifecycleStatus, 'in_service');
      await assert.rejects(service.createWorkOrder(otherTenant, { assetId: asset.id, maintenanceType: 'repair' }, 'eq-cross-0001'), { statusCode: 404 });
      await assert.rejects(service.getWorkOrder(otherTenant, '00000000-0000-4000-8000-000000001999'), { statusCode: 404 });

      const workOrderInput = { assetId: asset.id, maintenanceType: 'corrective maintenance', findings: 'Synthetic test finding' };
      const created = await service.createWorkOrder(reporter, workOrderInput, 'eq-workorder-0001');
      const replayed = await service.createWorkOrder(reporter, workOrderInput, 'eq-workorder-0001');
      assert.equal(replayed.id, created.id, 'work-order retry returns the original persisted record');
      await assert.rejects(service.createWorkOrder(reporter, { ...workOrderInput, findings: 'changed' }, 'eq-workorder-0001'), { statusCode: 409 });
      assert.equal(created.facilityId, ids.facilityA);
      assert.equal(created.workflowStatus, 'reported');
      const creator = await client.query(`SELECT am.created_by_staff_id,am.facility_id,am.organization_id,a.department_id
        FROM hms.asset_maintenance am JOIN hms.assets a ON a.id=am.asset_id WHERE am.id=$1::uuid`, [created.id]);
      assert.deepEqual(creator.rows[0], { created_by_staff_id: ids.staffReporter, facility_id: ids.facilityA, organization_id: ids.orgA, department_id: ids.departmentA });

      const triaged = await service.workOrderAction(reporter, created.id, 'triage', { expectedVersion: 1, reason: 'reviewed for test' }, 'eq-triage-0001');
      await assert.rejects(service.workOrderAction(reporter, created.id, 'authorize', { expectedVersion: 1, reason: 'stale version' }, 'eq-stale-0001'), { statusCode: 409 });
      const authorized = await service.workOrderAction(reporter, created.id, 'authorize', { expectedVersion: triaged.version, reason: 'authorized for synthetic test' }, 'eq-authorize-0001');
      const assigned = await service.workOrderAction(reporter, created.id, 'assign', { expectedVersion: authorized.version, assignedTechnicianStaffId: ids.staffTech, reason: 'assigned to active department technician' }, 'eq-assign-0001');
      assert.equal(assigned.assignedTechnicianStaffId, ids.staffTech);
      const started = await service.workOrderAction(technician, created.id, 'start', { expectedVersion: assigned.version }, 'eq-start-0001');
      assert.equal(started.workflowStatus, 'in_progress');
      const completed = await service.workOrderAction(technician, created.id, 'complete', { expectedVersion: started.version, workPerformed: 'Synthetic repair completed' }, 'eq-complete-0001');
      await assert.rejects(service.workOrderAction(technician, created.id, 'verify', { expectedVersion: completed.version, decision: 'verified', evidence: 'synthetic verification' }, 'eq-self-verify-01'), { statusCode: 403 });
      const returned = await service.workOrderAction(verifier, created.id, 'verify', { expectedVersion: completed.version, decision: 'returned_for_rework', reason: 'synthetic review requires rework', evidence: 'synthetic verification evidence' }, 'eq-verify-rework-01');
      assert.equal(returned.workflowStatus, 'returned_for_rework');
      await assert.rejects(service.equipmentAction(reporter, asset.id, 'return_to_service', { expectedVersion: 4, reason: 'must not bypass successful verification', evidence: 'synthetic attempted return', verificationId: '00000000-0000-4000-8000-000000001998' }, 'eq-return-too-early'), { statusCode: 409 });
      const rework = await service.workOrderAction(technician, created.id, 'rework', { expectedVersion: returned.version, reason: 'rework synthetic repair' }, 'eq-rework-0001');
      const completedAgain = await service.workOrderAction(technician, created.id, 'complete', { expectedVersion: rework.version, workPerformed: 'Synthetic rework completed' }, 'eq-complete-0002');
      const verified = await service.workOrderAction(verifier, created.id, 'verify', { expectedVersion: completedAgain.version, decision: 'verified', evidence: 'synthetic verification passed' }, 'eq-verify-pass-01');
      assert.equal(verified.workflowStatus, 'verified');
      const workDetail = await service.getWorkOrder(reporter, created.id);
      assert.equal(workDetail.verifications.length, 2);
      assert.equal(workDetail.verifications[0].decision, 'verified');
      assert.ok(workDetail.assignmentHistory.length >= 1);
      await assert.rejects(client.query('UPDATE hms.asset_maintenance_assignment_history SET reason=\'overwritten\' WHERE asset_maintenance_id=$1::uuid', [created.id]), /append-only|immutable/i);
      await assert.rejects(client.query('DELETE FROM hms.asset_maintenance_verifications WHERE asset_maintenance_id=$1::uuid', [created.id]), /append-only|immutable/i);
      const inReview = await client.query('SELECT lifecycle_status,version FROM hms.assets WHERE id=$1::uuid', [asset.id]);
      assert.deepEqual(inReview.rows[0], { lifecycle_status: 'return_review', version: 5 });
      const returnedToService = await service.equipmentAction(reporter, asset.id, 'return_to_service', { expectedVersion: 5, reason: 'successful synthetic verification recorded', evidence: 'synthetic return-to-service evidence', verificationId: workDetail.verifications[0].id }, 'eq-return-service-01');
      assert.equal(returnedToService.lifecycleStatus, 'in_service');
      assert.equal(returnedToService.version, 6);
      const equipmentDetail = await service.getEquipment(reporter, asset.id);
      assert.equal(equipmentDetail.lifecycleStatus, 'in_service');
      assert.ok(equipmentDetail.auditHistory.some((entry) => entry.action === 'equipment.return_to_service'));
      assert.ok(workDetail.history.some((entry) => entry.action === 'asset_maintenance.verify'));

      const audit = await client.query(`SELECT action,user_id FROM hms.audit_logs WHERE organization_id=$1::uuid AND entity_type IN ('asset','asset_maintenance') ORDER BY occurred_at,id`, [ids.orgA]);
      assert.ok(audit.rows.some((row) => row.action === 'asset_maintenance.authorize'));
      assert.ok(audit.rows.some((row) => row.action === 'asset_maintenance.verify'));
      assert.ok(audit.rows.some((row) => row.action === 'equipment.return_to_service'));
      assert.ok(audit.rows.every((row) => [ids.appReporter, ids.appTech, ids.appVerifier].includes(row.user_id)));
      const actions = await client.query(`SELECT count(*)::int AS count, bool_and(request_status='completed') AS completed FROM hms.equipment_action_requests WHERE organization_id=$1::uuid`, [ids.orgA]);
      assert.ok(actions.rows[0].count >= 10);
      assert.equal(actions.rows[0].completed, true);
      return { database: target.database, auditCount: audit.rowCount, actionCount: actions.rows[0].count };
    } finally {
      if (pool) await pool.end();
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
    }
  } });
  assert.equal(replay.cleaned, true);
  assert.match(replay.database, /^hms_migration_runner_test_/);
  assert.ok(replay.result.auditCount > 0);
});
