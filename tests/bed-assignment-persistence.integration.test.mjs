import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import {
  applyMigrations,
  discoverCleanInstallSeeds,
  discoverMigrations,
  readBaseline,
  recordCleanInstallBaseline,
} from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

const id = () => randomUUID();

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('Unsupported psql directive in the approved schema artifact.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

async function createSyntheticOrganization(client, services, label) {
  const organizationId = id();
  const facilityId = id();
  const authUserId = id();
  const userId = id();
  const staffId = id();

  await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2)', [
    organizationId,
    `Synthetic bed assignment ${label} ${organizationId}`,
  ]);
  await client.query(
    `INSERT INTO hms.facilities(id,organization_id,code,name,active)
     VALUES($1,$2,$3,$4,true)`,
    [facilityId, organizationId, `BA-${facilityId.slice(0, 8)}`, `Synthetic facility ${label}`],
  );
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [userId, authUserId, `ba-${userId.slice(0, 8)}`],
  );
  await client.query(`
    INSERT INTO hms.staff(
      id,organization_id,user_id,employee_number,first_name,last_name,employment_status
    ) VALUES($1,$2,$3,$4,'Synthetic', $5,'active')
  `, [staffId, organizationId, userId, `BA-${staffId.slice(0, 8)}`, `Actor ${label}`]);

  const ward = await services.createWardService(organizationId, {
    facilityId,
    code: `BA-W-${id().slice(0, 8)}`,
    name: `Synthetic ward ${label}`,
    active: true,
  });
  const room = await services.createRoomService(organizationId, {
    wardId: ward.id,
    roomNumber: `BA-R-${id().slice(0, 8)}`,
    active: true,
  });
  const bed = await services.createBedService(organizationId, {
    wardId: ward.id,
    roomId: room.id,
    bedNumber: `BA-B-${id().slice(0, 8)}`,
    active: true,
    operationalStatus: 'available',
  });

  return {
    organizationId,
    facilityId,
    authUserId,
    userId,
    staffId,
    bed,
  };
}

async function createSyntheticAdmission(client, services, organization, label) {
  const patientId = id();
  const encounterId = id();
  await client.query(`
    INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name)
    VALUES($1,$2,$3,'Synthetic',$4)
  `, [patientId, organization.organizationId, `BA-MRN-${patientId}`, `Patient ${label}`]);
  await client.query(`
    INSERT INTO hms.encounters(
      id,facility_id,patient_id,encounter_number,encounter_type,status
    ) VALUES($1,$2,$3,$4,'inpatient','in_progress')
  `, [encounterId, organization.facilityId, patientId, `BA-ENC-${encounterId}`]);

  const admission = await services.createAdmissionService(
    organization.organizationId,
    organization.authUserId,
    {
      encounterId,
      patientId,
      admissionType: 'inpatient',
      admittedAt: new Date().toISOString(),
    },
  );
  assert.equal(admission.status, 'admitted');
  return admission;
}

async function assertNotFound(operation) {
  await assert.rejects(operation, (error) => error?.name === 'NotFoundError');
}

test('bed assignments persist, drive available-only occupancy, audit transitions, and remain organization-scoped', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL
    && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const seedDiscovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${seedDiscovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalCaFile = process.env.DATABASE_CA_FILE;
  const globalForDatabase = globalThis;
  const previousPool = globalForDatabase.pgPool;

  try {
    const replay = await withDisposablePostgres({
      provisioningUrl: process.env.HMS_MIGRATION_TEST_PROVISIONING_URL,
      action: async ({ client, target, targetUrl, runId }) => {
        await client.query('BEGIN');
        try {
          await client.query(stripPgDumpClientDirectives(artifact.toString('utf8')));
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK').catch(() => {});
          throw error;
        }
        await recordCleanInstallBaseline({
          client,
          baselineInfo,
          target,
          cleanInstallSeeds: seedDiscovery.seeds,
          provisionerRunId: runId,
        });
        await applyMigrations({
          client,
          baselineInfo,
          migrations,
          cleanInstallSeeds: seedDiscovery.seeds,
          targetProjectRef: 'local-test',
        });

        // Only the helper-created database is available to the application pool.
        process.env.DATABASE_URL = targetUrl;
        const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
        if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
        else delete process.env.DATABASE_CA_FILE;
        if (previousPool !== undefined) delete globalForDatabase.pgPool;
        let pool;

        try {
          ({ pool } = await import('../src/lib/database.ts'));
          const services = {
            createAdmissionService: (await import('../src/modules/admissions/admission.service.ts')).createAdmissionService,
            createBedAssignmentService: (await import('../src/modules/bed-assignments/bed-assignment.service.ts')).createBedAssignmentService,
            getBedAssignmentService: (await import('../src/modules/bed-assignments/bed-assignment.service.ts')).getBedAssignmentService,
            searchBedAssignmentsService: (await import('../src/modules/bed-assignments/bed-assignment.service.ts')).searchBedAssignmentsService,
            updateBedAssignmentService: (await import('../src/modules/bed-assignments/bed-assignment.service.ts')).updateBedAssignmentService,
            createWardService: (await import('../src/modules/wards/ward.service.ts')).createWardService,
            createRoomService: (await import('../src/modules/rooms/room.service.ts')).createRoomService,
            createBedService: (await import('../src/modules/beds/bed.service.ts')).createBedService,
            searchBedsService: (await import('../src/modules/beds/bed.service.ts')).searchBedsService,
          };

          const organizationA = await createSyntheticOrganization(client, services, 'A');
          const organizationB = await createSyntheticOrganization(client, services, 'B');
          const admissionA = await createSyntheticAdmission(client, services, organizationA, 'A1');
          const secondAdmissionA = await createSyntheticAdmission(client, services, organizationA, 'A2');
          const admissionB = await createSyntheticAdmission(client, services, organizationB, 'B1');

          const availableBefore = await services.searchBedsService(organizationA.organizationId, {
            active: true,
            operationalStatus: 'available',
            availableOnly: true,
            page: 1,
            limit: 100,
          });
          assert.ok(availableBefore.data.some((bed) => bed.id === organizationA.bed.id));

          const assignmentA = await services.createBedAssignmentService(
            organizationA.organizationId,
            organizationA.authUserId,
            admissionA.id,
            { bedId: organizationA.bed.id, reasonForChange: 'Synthetic Organization A placement' },
          );
          const assignmentB = await services.createBedAssignmentService(
            organizationB.organizationId,
            organizationB.authUserId,
            admissionB.id,
            { bedId: organizationB.bed.id, reasonForChange: 'Synthetic Organization B placement' },
          );

          assert.equal(assignmentA.status, 'active');
          assert.equal(assignmentA.bedId, organizationA.bed.id);
          assert.equal(assignmentB.status, 'active');
          assert.equal(assignmentB.bedId, organizationB.bed.id);

          const persistedA = await client.query(`
            SELECT id, admission_id, patient_id, bed_id, assigned_by_staff_id, status, ends_at
            FROM hms.bed_assignments WHERE id = $1
          `, [assignmentA.id]);
          assert.equal(persistedA.rowCount, 1);
          assert.deepEqual(persistedA.rows[0], {
            id: assignmentA.id,
            admission_id: admissionA.id,
            patient_id: admissionA.patientId,
            bed_id: organizationA.bed.id,
            assigned_by_staff_id: organizationA.staffId,
            status: 'active',
            ends_at: null,
          });

          const occupiedCount = await client.query(`
            SELECT count(*)::integer AS count
            FROM hms.bed_assignments
            WHERE bed_id = $1 AND status = 'active' AND ends_at IS NULL
          `, [organizationA.bed.id]);
          assert.equal(occupiedCount.rows[0].count, 1);

          const availableWhileAssigned = await services.searchBedsService(organizationA.organizationId, {
            active: true,
            operationalStatus: 'available',
            availableOnly: true,
            page: 1,
            limit: 100,
          });
          assert.ok(!availableWhileAssigned.data.some((bed) => bed.id === organizationA.bed.id));

          await assert.rejects(
            services.createBedAssignmentService(
              organizationA.organizationId,
              organizationA.authUserId,
              secondAdmissionA.id,
              { bedId: organizationA.bed.id, reasonForChange: 'Duplicate occupancy must fail' },
            ),
            (error) => error?.name === 'ConflictError',
          );
          const activeAfterConflict = await client.query(`
            SELECT count(*)::integer AS count
            FROM hms.bed_assignments
            WHERE bed_id = $1 AND status = 'active' AND ends_at IS NULL
          `, [organizationA.bed.id]);
          assert.equal(activeAfterConflict.rows[0].count, 1);

          const visibleToA = await services.searchBedAssignmentsService(organizationA.organizationId, {
            status: 'active',
            page: 1,
            limit: 100,
          });
          assert.deepEqual(visibleToA.data.map((row) => row.id), [assignmentA.id]);
          await assertNotFound(services.getBedAssignmentService(organizationA.organizationId, assignmentB.id));

          const organizationBStateBefore = await client.query(`
            SELECT id, admission_id, bed_id, assigned_by_staff_id, status,
                   ends_at::text AS ends_at, reason_for_change
            FROM hms.bed_assignments WHERE id = $1
          `, [assignmentB.id]);
          assert.equal(organizationBStateBefore.rowCount, 1);
          await assertNotFound(services.updateBedAssignmentService(
            organizationA.organizationId,
            organizationA.authUserId,
            assignmentB.id,
            { reasonForChange: 'Cross-organization update attempt' },
          ));
          const organizationBStateAfter = await client.query(`
            SELECT id, admission_id, bed_id, assigned_by_staff_id, status,
                   ends_at::text AS ends_at, reason_for_change
            FROM hms.bed_assignments WHERE id = $1
          `, [assignmentB.id]);
          assert.deepEqual(organizationBStateAfter.rows[0], organizationBStateBefore.rows[0]);

          const completedA = await services.updateBedAssignmentService(
            organizationA.organizationId,
            organizationA.authUserId,
            assignmentA.id,
            { reasonForChange: 'Synthetic assignment completion' },
          );
          assert.equal(completedA.status, 'completed');
          assert.ok(completedA.endsAt);

          const persistedCompletedA = await client.query(`
            SELECT status, ends_at, reason_for_change
            FROM hms.bed_assignments WHERE id = $1
          `, [assignmentA.id]);
          assert.equal(persistedCompletedA.rows[0].status, 'completed');
          assert.ok(persistedCompletedA.rows[0].ends_at);
          assert.equal(persistedCompletedA.rows[0].reason_for_change, 'Synthetic assignment completion');

          const availableAfterCompletion = await services.searchBedsService(organizationA.organizationId, {
            active: true,
            operationalStatus: 'available',
            availableOnly: true,
            page: 1,
            limit: 100,
          });
          assert.ok(availableAfterCompletion.data.some((bed) => bed.id === organizationA.bed.id));

          const audit = await client.query(`
            SELECT action, entity_type, entity_id, new_values->>'status' AS recorded_status
            FROM hms.audit_logs
            WHERE entity_type = 'bed_assignment'
              AND entity_id = ANY($1::uuid[])
            ORDER BY id
          `, [[assignmentA.id, assignmentB.id]]);
          const auditKeys = audit.rows.map((row) => `${row.action}:${row.entity_id}:${row.recorded_status}`);
          assert.ok(auditKeys.includes(`bed_assignment.created:${assignmentA.id}:active`));
          assert.ok(auditKeys.includes(`bed_assignment.completed:${assignmentA.id}:completed`));
          assert.ok(auditKeys.includes(`bed_assignment.created:${assignmentB.id}:active`));

          return {
            organizationAId: organizationA.organizationId,
            organizationBId: organizationB.organizationId,
            assignmentAId: assignmentA.id,
            assignmentBId: assignmentB.id,
            assignmentAStatus: persistedCompletedA.rows[0].status,
            assignmentBStatus: organizationBStateAfter.rows[0].status,
            auditEventCount: audit.rowCount,
          };
        } finally {
          if (pool) await pool.end();
          if (previousPool === undefined) delete globalForDatabase.pgPool;
          else globalForDatabase.pgPool = previousPool;
        }
      },
    });

    assert.equal(replay.cleaned, true);
    assert.equal(replay.result.assignmentAStatus, 'completed');
    assert.equal(replay.result.assignmentBStatus, 'active');
    assert.equal(replay.result.auditEventCount, 3);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
  }
});
