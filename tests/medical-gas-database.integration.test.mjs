import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  applyMigrations,
  discoverCleanInstallSeeds,
  discoverMigrations,
  readBaseline,
  recordCleanInstallBaseline,
  sha256,
} from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

const databaseAvailable = Boolean(process.env.HMS_MIGRATION_TEST_PROVISIONING_URL);
const ids = {
  orgA: '00000000-0000-4000-8000-000000000101', orgB: '00000000-0000-4000-8000-000000000102',
  facilityA: '00000000-0000-4000-8000-000000000201', facilityB: '00000000-0000-4000-8000-000000000202',
  appUser: '00000000-0000-4000-8000-000000000301', authUser: '00000000-0000-4000-8000-000000000401', staff: '00000000-0000-4000-8000-000000000501',
  gasTypeA: '00000000-0000-4000-8000-000000000601', gasTypeB: '00000000-0000-4000-8000-000000000602',
  assetA: '00000000-0000-4000-8000-000000000701', assetB: '00000000-0000-4000-8000-000000000702',
  locationA: '00000000-0000-4000-8000-000000000801', locationB: '00000000-0000-4000-8000-000000000802',
};

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) throw new Error('Unsupported psql directive in approved schema artifact.');
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

test('Medical Gas workflow enforces tenant scope, actor attribution, idempotency, versions, audit and history', {
  skip: !databaseAvailable && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const seedInfo = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${seedInfo.manifest.baseline.schemaArtifact}`, import.meta.url));
  assert.equal(sha256(artifact), seedInfo.manifest.baseline.schemaArtifactSha256);

  const replay = await withDisposablePostgres({ action: async ({ client, targetUrl, target, runId }) => {
    const previousDatabaseUrl = process.env.DATABASE_URL;
    let pool;
    try {
      await client.query('BEGIN');
      try { await client.query(stripPgDumpClientDirectives(artifact.toString('utf8'))); await client.query('COMMIT'); }
      catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
      await recordCleanInstallBaseline({ client, baselineInfo, target, cleanInstallSeeds: seedInfo.seeds, provisionerRunId: runId });
      await applyMigrations({ client, baselineInfo, migrations, cleanInstallSeeds: seedInfo.seeds, targetProjectRef: 'local-test' });

      await client.query(`INSERT INTO hms.organizations(id,name) VALUES($1::uuid,'Medical Gas Test A'),($2::uuid,'Medical Gas Test B')`, [ids.orgA,ids.orgB]);
      await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name) VALUES($1::uuid,$2::uuid,'MGA','MG facility A'),($3::uuid,$4::uuid,'MGB','MG facility B')`, [ids.facilityA,ids.orgA,ids.facilityB,ids.orgB]);
      await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1::uuid,$2::uuid,'mg-test-user','active')`, [ids.appUser,ids.authUser]);
      await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,first_name,last_name,employment_status) VALUES($1::uuid,$2::uuid,$3::uuid,'Medical','Gas','active')`, [ids.staff,ids.orgA,ids.appUser]);
      await client.query(`INSERT INTO hms.gas_types(id,organization_id,code,name) VALUES($1::uuid,$2::uuid,'MG_TEST_A','Configured test type'),($3::uuid,$4::uuid,'MG_TEST_B','Other tenant type')`, [ids.gasTypeA,ids.orgA,ids.gasTypeB,ids.orgB]);
      await client.query(`INSERT INTO hms.assets(id,organization_id,facility_id,asset_number,asset_type,name) VALUES($1::uuid,$2::uuid,$3::uuid,'MGA-1','test','Test shared asset A'),($4::uuid,$5::uuid,$6::uuid,'MGB-1','test','Test shared asset B')`, [ids.assetA,ids.orgA,ids.facilityA,ids.assetB,ids.orgB,ids.facilityB]);
      await client.query(`INSERT INTO hms.locations(id,facility_id,name,location_type) VALUES($1::uuid,$2::uuid,'Test location A','room'),($3::uuid,$4::uuid,'Test location B','room')`, [ids.locationA,ids.facilityA,ids.locationB,ids.facilityB]);

      process.env.DATABASE_URL = targetUrl;
      const database = await import('../src/lib/database.ts');
      pool = database.pool;
      const service = await import('../src/modules/medical-gas/medical-gas.service.ts');
      const scopeA = { organizationId: ids.orgA, userId: ids.authUser };
      const scopeB = { organizationId: ids.orgB, userId: '00000000-0000-4000-8000-000000000402' };

      const serviceBody = { facilityId: ids.facilityA, serviceCode: 'SITE-SERVICE-A', serviceName: 'Configured test service', serviceKind: 'medical_gas', gasTypeId: ids.gasTypeA };
      const serviceCreateKey = 'mg-service-create-001';
      const createdService = await service.createService(scopeA, serviceCreateKey, serviceBody);
      assert.equal(createdService.verificationState, 'not_verified');
      const replayedService = await service.createService(scopeA, serviceCreateKey, serviceBody);
      assert.equal(replayedService.id, createdService.id, 'same key replays the completed creation');
      await assert.rejects(service.createService(scopeA, serviceCreateKey, { ...serviceBody, serviceName: 'Different request' }), { statusCode: 409 });
      await assert.rejects(service.createService(scopeB, 'mg-cross-org-service-01', { ...serviceBody, facilityId: ids.facilityA }), { statusCode: 404 });

      const systemBody = { serviceId: createdService.id, assetId: ids.assetA, systemName: 'Configured test system', engineeringIdentifier: 'MG-SYS-1' };
      const system = await service.createSystem(scopeA, ids.facilityA, 'mg-system-create-001', systemBody);
      assert.equal(system.operationalState, 'commissioning');
      assert.equal(system.createdByStaffId, ids.staff, 'created actor resolves to the authenticated organization staff record');
      const separateSystem = await service.createSystem(scopeA, ids.facilityA, 'mg-system-create-002', { ...systemBody, systemName: 'Separate system', engineeringIdentifier: 'MG-SYS-2' });
      await assert.rejects(service.transitionSystem(scopeA, ids.facilityA, system.id, 'activate', 'mg-system-activate-01', { expectedVersion: 1, reason: 'Activation test', documentationReference: 'test evidence' }), { statusCode: 409 });
      const verifiedService = await service.verifyService(scopeA, ids.facilityA, createdService.id, 'mg-service-verify-001', { expectedVersion: 1, verificationReference: 'site verification reference', reason: 'recorded during test' });
      assert.equal(verifiedService.version, 2);
      const activated = await service.transitionSystem(scopeA, ids.facilityA, system.id, 'activate', 'mg-system-activate-02', { expectedVersion: 1, reason: 'Activation test', documentationReference: 'commissioning record reference' });
      assert.equal(activated.operationalState, 'active');
      assert.equal(activated.version, 2);
      await assert.rejects(service.transitionSystem(scopeA, ids.facilityA, system.id, 'isolate', 'mg-system-stale-01', { expectedVersion: 1, reason: 'stale update' }), { statusCode: 409 });
      await service.transitionSystem(scopeA, ids.facilityA, system.id, 'take-out-of-service', 'mg-system-next-001', { expectedVersion: 2, reason: 'Concurrent update test' });
      const activationReplay = await service.transitionSystem(scopeA, ids.facilityA, system.id, 'activate', 'mg-system-activate-02', { expectedVersion: 1, reason: 'Activation test', documentationReference: 'commissioning record reference' });
      assert.equal(activationReplay.operationalState, 'active', 'completed replay returns the stored result after current state changes');

      await assert.rejects(service.createSystem(scopeA, ids.facilityB, 'mg-cross-facility-01', { serviceId: createdService.id, systemName: 'Cross-facility system' }), { statusCode: 404 });
      await assert.rejects(service.createSystem(scopeA, ids.facilityA, 'mg-cross-asset-001', { serviceId: createdService.id, assetId: ids.assetB, systemName: 'Invalid asset system' }), { statusCode: 400 });
      const component = await service.createComponent(scopeA, ids.facilityA, 'mg-component-create-01', { systemId: system.id, componentType: 'outlet', engineeringIdentifier: 'MG-C-1' });
      await assert.rejects(service.createComponent(scopeA, ids.facilityA, 'mg-cross-parent-001', { systemId: system.id, parentComponentId: '00000000-0000-4000-8000-000000000999', componentType: 'terminal' }), { statusCode: 400 });
      const separateComponent = await service.createComponent(scopeA, ids.facilityA, 'mg-component-create-02', { systemId: separateSystem.id, componentType: 'terminal', engineeringIdentifier: 'MG-C-2' });
      await assert.rejects(service.createComponent(scopeA, ids.facilityA, 'mg-cross-system-parent', { systemId: system.id, parentComponentId: separateComponent.id, componentType: 'terminal' }), { statusCode: 400 });

      const stateBeforeFailedInspection = await client.query('SELECT operational_state FROM hms.medical_gas_systems WHERE id=$1::uuid', [system.id]);
      assert.equal(stateBeforeFailedInspection.rows[0].operational_state, 'out_of_service', 'the explicit operator state is already out of service before inspection finalization');
      const inspection = await service.createInspection(scopeA, ids.facilityA, 'mg-inspection-create1', { systemId: system.id, componentId: component.id, inspectionType: 'Site-defined test', observedValues: { observation: { value: 'recorded', unit: 'site-defined' } } });
      const finalized = await service.finalizeInspection(scopeA, ids.facilityA, inspection.id, 'mg-inspection-final-1', { expectedVersion: 1, outcome: 'failed' });
      assert.equal(finalized.status, 'finalized');
      assert.equal(finalized.finalizedByStaffId, ids.staff);
      const afterFailedInspection = await client.query('SELECT operational_state FROM hms.medical_gas_systems WHERE id=$1::uuid', [system.id]);
      assert.equal(afterFailedInspection.rows[0].operational_state, stateBeforeFailedInspection.rows[0].operational_state, 'a failed inspection is recorded without inventing an automatic safety judgment or changing the explicitly recorded state');
      await assert.rejects(service.updateInspectionDraft(scopeA, ids.facilityA, inspection.id, 'mg-inspection-patch01', { expectedVersion: 1, notes: 'not allowed' }), { statusCode: 409 });
      await assert.rejects(client.query(`UPDATE hms.medical_gas_inspections SET notes='overwrite' WHERE id=$1::uuid`, [inspection.id]), /immutable|append-only/i);
      const amendment = await service.amendInspection(scopeA, ids.facilityA, inspection.id, 'mg-inspection-amend1', { correctionReason: 'Recorded correction reason' });
      assert.equal(amendment.status, 'draft');
      assert.equal(amendment.supersedesInspectionId, inspection.id);

      const fault = await service.createFault(scopeA, ids.facilityA, 'mg-fault-report-001', { systemId: system.id, assetId: ids.assetA, faultType: 'reported observation', description: 'test report' });
      assert.equal(fault.reportedByStaffId, ids.staff);
      await assert.rejects(service.createFault(scopeA, ids.facilityA, 'mg-fault-spoof-001', { systemId: system.id, faultType: 'test', description: 'test', reportedByStaffId: ids.staff }), { statusCode: 400 });
      const ack = await service.transitionFault(scopeA, ids.facilityA, fault.id, 'acknowledge', 'mg-fault-ack-0001', { expectedVersion: 1 });
      assert.equal(ack.acknowledgedByStaffId, ids.staff);
      const requirement = await service.createMaintenanceRequirement(scopeA, ids.facilityA, 'mg-maint-report1', { systemId: system.id, faultId: fault.id, assetId: ids.assetA, maintenanceType: 'Test maintenance', details: 'Shared work request for integration test' });
      const authorized = await service.authorizeMaintenanceRequirement(scopeA, ids.facilityA, requirement.id, 'mg-maint-auth-001', { expectedVersion: 1, authorizationReason: 'authorized in test' });
      assert.equal(authorized.requirementState, 'authorized');
      assert.equal(authorized.workStatus, 'scheduled');
      assert.equal(authorized.authorizedByStaffId, ids.staff);
      const openedFault = await client.query('SELECT status,maintenance_id FROM hms.medical_gas_faults WHERE id=$1::uuid', [fault.id]);
      assert.equal(openedFault.rows[0].status, 'work_open');
      assert.equal(openedFault.rows[0].maintenance_id, authorized.assetMaintenanceId);

      const cylinder = await service.createCylinder(scopeA, ids.facilityA, 'mg-cylinder-create1', { gasTypeId: ids.gasTypeA, cylinderNumber: 'TEST-CYL-1' });
      assert.equal(cylinder.status, 'unverified');
      await assert.rejects(service.transitionCylinder(scopeA, ids.facilityA, cylinder.id, 'release', 'mg-cylinder-release1', { expectedVersion: 1, reason: 'test', evidenceReference: 'test evidence' }), { statusCode: 409 });
      const quarantined = await service.transitionCylinder(scopeA, ids.facilityA, cylinder.id, 'quarantine', 'mg-cylinder-quar-01', { expectedVersion: 1, reason: 'recorded test quarantine' });
      assert.equal(quarantined.status, 'quarantined');
      const released = await service.transitionCylinder(scopeA, ids.facilityA, cylinder.id, 'release', 'mg-cylinder-release2', { expectedVersion: 2, reason: 'test disposition', evidenceReference: 'test evidence' });
      assert.equal(released.status, 'available');
      const firstMoveInput = { expectedVersion: 3, toLocationId: ids.locationA, movementType: 'initial_placement', reason: 'test placement' };
      const firstMove = await service.moveCylinder(scopeA, ids.facilityA, cylinder.id, 'mg-cylinder-move-001', firstMoveInput);
      assert.equal(firstMove.cylinder.currentLocationId, ids.locationA);
      const secondMove = await service.moveCylinder(scopeA, ids.facilityA, cylinder.id, 'mg-cylinder-move-002', { expectedVersion: 4, toLocationId: ids.locationB, movementType: 'relocation', reason: 'invalid facility check' }).catch((error) => error);
      assert.equal(secondMove.statusCode, 400);
      const movedBack = await service.moveCylinder(scopeA, ids.facilityA, cylinder.id, 'mg-cylinder-move-002', { expectedVersion: 4, toLocationId: ids.locationA, movementType: 'relocation', reason: 'test relocation' });
      const replayedMove = await service.moveCylinder(scopeA, ids.facilityA, cylinder.id, 'mg-cylinder-move-001', firstMoveInput);
      assert.equal(replayedMove.movement.id, firstMove.movement.id);
      assert.equal(movedBack.cylinder.version, 5);
      const movementRows = await client.query('SELECT count(*)::int AS count,moved_by_staff_id FROM hms.gas_cylinder_movements WHERE cylinder_id=$1::uuid GROUP BY moved_by_staff_id', [cylinder.id]);
      assert.equal(movementRows.rows[0].count, 2);
      assert.equal(movementRows.rows[0].moved_by_staff_id, ids.staff);
      await assert.rejects(service.moveCylinder(scopeA, ids.facilityA, cylinder.id, 'mg-cylinder-spoof1', { expectedVersion: 5, toLocationId: ids.locationA, movementType: 'relocation', reason: 'spoof', movedByStaffId: ids.staff }), { statusCode: 400 });
      const concurrentMoves = await Promise.allSettled([
        service.moveCylinder(scopeA, ids.facilityA, cylinder.id, 'mg-cylinder-race-a01', { expectedVersion: 5, toLocationId: ids.locationA, movementType: 'relocation', reason: 'concurrent update A' }),
        service.moveCylinder(scopeA, ids.facilityA, cylinder.id, 'mg-cylinder-race-b01', { expectedVersion: 5, toLocationId: ids.locationB, movementType: 'relocation', reason: 'concurrent update B' }),
      ]);
      assert.equal(concurrentMoves.filter((result) => result.status === 'fulfilled').length, 1);
      const rejectedMove = concurrentMoves.find((result) => result.status === 'rejected');
      assert.equal(rejectedMove.reason.statusCode, 409, 'the stale concurrent cylinder mutation is rejected');
      const finalCylinder = await client.query('SELECT version FROM hms.gas_cylinders WHERE id=$1::uuid', [cylinder.id]);
      assert.equal(finalCylinder.rows[0].version, 6, 'only the successful concurrent movement advances the cylinder version');

      const audit = await client.query(`SELECT action,entity_type,user_id FROM hms.audit_logs WHERE organization_id=$1::uuid AND entity_type IN ('medical_gas_system','medical_gas_inspection','medical_gas_fault','gas_cylinder') ORDER BY id`, [ids.orgA]);
      assert.ok(audit.rowCount >= 10);
      assert.ok(audit.rows.every((entry) => entry.user_id === ids.appUser), 'all sampled audit events resolve to the authenticated HMS user');
      assert.ok(audit.rows.some((entry) => entry.action === 'medical_gas.inspection.finalize'));
      assert.ok(audit.rows.some((entry) => entry.action === 'medical_gas.cylinder.move'));
      const ledger = await client.query('SELECT count(*)::int AS count FROM hms.medical_gas_action_requests WHERE organization_id=$1::uuid', [ids.orgA]);
      assert.ok(ledger.rows[0].count >= 15);
      const actionActors = await client.query('SELECT DISTINCT actor_user_id,facility_id FROM hms.medical_gas_action_requests WHERE organization_id=$1::uuid', [ids.orgA]);
      assert.deepEqual(actionActors.rows, [{ actor_user_id: ids.appUser, facility_id: ids.facilityA }], 'idempotency history is attributed to the server-resolved actor and facility');

      return { database: target.database, auditCount: audit.rowCount, actionCount: ledger.rows[0].count };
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
