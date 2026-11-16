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

test('admission, bed transfer, and discharge persist one coherent inpatient lifecycle and its audit history', {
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
    const replay = await withDisposablePostgres({ action: async ({ client, target, targetUrl, runId }) => {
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

      // Point the application pool only at the helper-created target. An existing
      // DATABASE_URL is never used to provision or select the test database.
      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      if (previousPool !== undefined) delete globalForDatabase.pgPool;
      let pool;

      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const organizationId = id();
        const facilityId = id();
        const destinationFacilityId = id();
        const authUserId = id();
        const userId = id();
        const staffId = id();
        const patientId = id();
        const encounterId = id();
        const otherOrganizationId = id();

        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2)', [
          organizationId,
          `Synthetic inpatient workflow ${organizationId}`,
        ]);
        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2)', [
          otherOrganizationId,
          `Synthetic inpatient isolation ${otherOrganizationId}`,
        ]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES
            ($1,$2,$3,'Synthetic inpatient source',true),
            ($4,$2,$5,'Synthetic inpatient destination',true)
        `, [
          facilityId,
          organizationId,
          `IP-${facilityId.slice(0, 8)}`,
          destinationFacilityId,
          `IP-${destinationFacilityId.slice(0, 8)}`,
        ]);
        await client.query(
          `INSERT INTO hms.app_users(id,auth_user_id,username,status)
           VALUES($1,$2,$3,'active')`,
          [userId, authUserId, `ip-${userId.slice(0, 8)}`],
        );
        await client.query(`
          INSERT INTO hms.staff(
            id,organization_id,user_id,employee_number,first_name,last_name,employment_status
          ) VALUES($1,$2,$3,$4,'Synthetic','Inpatient Actor','active')
        `, [staffId, organizationId, userId, `IP-${staffId.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name)
          VALUES($1,$2,$3,'Synthetic','Inpatient Patient')
        `, [patientId, organizationId, `IP-MRN-${patientId}`]);
        await client.query(`
          INSERT INTO hms.encounters(
            id,facility_id,patient_id,encounter_number,encounter_type,status
          ) VALUES($1,$2,$3,$4,'inpatient','in_progress')
        `, [encounterId, facilityId, patientId, `IP-ENC-${encounterId}`]);

        const { createWardService } = await import('../src/modules/wards/ward.service.ts');
        const { createRoomService } = await import('../src/modules/rooms/room.service.ts');
        const { createBedService } = await import('../src/modules/beds/bed.service.ts');
        const sourceWard = await createWardService(organizationId, {
          facilityId,
          code: `IP-W-${id().slice(0, 8)}`,
          name: 'Synthetic source ward',
          active: true,
        });
        const destinationWard = await createWardService(organizationId, {
          facilityId: destinationFacilityId,
          code: `IP-W-${id().slice(0, 8)}`,
          name: 'Synthetic destination ward',
          active: true,
        });
        const sourceRoom = await createRoomService(organizationId, {
          wardId: sourceWard.id,
          roomNumber: `IP-R-${id().slice(0, 8)}`,
          active: true,
        });
        const destinationRoom = await createRoomService(organizationId, {
          wardId: destinationWard.id,
          roomNumber: `IP-R-${id().slice(0, 8)}`,
          active: true,
        });
        const sourceBed = await createBedService(organizationId, {
          wardId: sourceWard.id,
          roomId: sourceRoom.id,
          bedNumber: `IP-B-${id().slice(0, 8)}`,
          active: true,
          operationalStatus: 'available',
        });
        const destinationBed = await createBedService(organizationId, {
          wardId: destinationWard.id,
          roomId: destinationRoom.id,
          bedNumber: `IP-B-${id().slice(0, 8)}`,
          active: true,
          operationalStatus: 'available',
        });

        const { createAdmissionService } = await import('../src/modules/admissions/admission.service.ts');
        const { createBedAssignmentService } = await import('../src/modules/bed-assignments/bed-assignment.service.ts');
        const { createPatientTransferService, updatePatientTransferService } = await import('../src/modules/patient-transfers/patient-transfer.service.ts');
        const { createDischargeService } = await import('../src/modules/discharges/discharge.service.ts');

        const admission = await createAdmissionService(organizationId, authUserId, {
          encounterId,
          patientId,
          admissionType: 'inpatient',
          admittedAt: new Date().toISOString(),
        });
        assert.equal(admission.status, 'admitted');

        const initialAssignment = await createBedAssignmentService(
          organizationId,
          authUserId,
          admission.id,
          { bedId: sourceBed.id, reasonForChange: 'Initial synthetic placement' },
        );
        assert.equal(initialAssignment.status, 'active');
        assert.equal(initialAssignment.bedId, sourceBed.id);

        const transfer = await createPatientTransferService(organizationId, authUserId, encounterId, {
          facilityId,
          patientId,
          encounterId,
          admissionId: admission.id,
          transferNumber: `IP-PT-${id()}`,
          transferType: 'interfacility',
          fromFacilityId: facilityId,
          toFacilityId: destinationFacilityId,
          fromBedId: sourceBed.id,
          toBedId: destinationBed.id,
          reason: 'Synthetic inpatient facility transfer',
        });
        assert.equal(transfer.status, 'requested');

        for (const status of ['accepted', 'departed', 'arrived', 'completed']) {
          const updated = await updatePatientTransferService(
            organizationId,
            authUserId,
            transfer.id,
            { status },
          );
          assert.equal(updated.status, status);
        }

        const assignmentRowsAfterTransfer = await client.query(`
          SELECT bed_id, status, ends_at
          FROM hms.bed_assignments
          WHERE admission_id = $1
          ORDER BY bed_id
        `, [admission.id]);
        assert.equal(assignmentRowsAfterTransfer.rowCount, 2);
        const expectedTransferAssignments = [
          [sourceBed.id, 'completed'],
          [destinationBed.id, 'active'],
        ].sort(([leftBedId], [rightBedId]) => leftBedId.localeCompare(rightBedId));
        assert.deepEqual(
          assignmentRowsAfterTransfer.rows.map((row) => [row.bed_id, row.status]),
          expectedTransferAssignments,
        );
        assert.ok(assignmentRowsAfterTransfer.rows.find((row) => row.bed_id === sourceBed.id)?.ends_at);
        assert.equal(assignmentRowsAfterTransfer.rows.find((row) => row.bed_id === destinationBed.id)?.ends_at, null);

        const transferRow = await client.query(
          'SELECT status, admission_id, to_bed_id FROM hms.patient_transfers WHERE id=$1',
          [transfer.id],
        );
        assert.deepEqual(transferRow.rows[0], {
          status: 'completed',
          admission_id: admission.id,
          to_bed_id: destinationBed.id,
        });

        await assert.rejects(
          createDischargeService(otherOrganizationId, authUserId, admission.id, {
            dischargedAt: new Date().toISOString(),
            disposition: 'home',
            dischargeInstructions: 'Synthetic cross-organization attempt',
          }),
          /was not found in this organization/i,
          'another organization cannot discharge this admission',
        );
        const afterDeniedDischarge = await client.query(
          'SELECT count(*)::integer AS count FROM hms.discharges WHERE admission_id=$1',
          [admission.id],
        );
        assert.equal(afterDeniedDischarge.rows[0].count, 0);

        const discharge = await createDischargeService(organizationId, authUserId, admission.id, {
          dischargedAt: new Date().toISOString(),
          disposition: 'home',
          dischargeInstructions: 'Synthetic integration-test instructions',
        });
        assert.equal(discharge.admissionId, admission.id);
        await assert.rejects(
          createDischargeService(organizationId, authUserId, admission.id, {
            dischargedAt: new Date().toISOString(),
            disposition: 'home',
            dischargeInstructions: 'Synthetic duplicate attempt',
          }),
          /Only an admitted patient can be discharged/,
          'a discharged admission cannot be discharged again',
        );
        const dischargeCount = await client.query(
          'SELECT count(*)::integer AS count FROM hms.discharges WHERE admission_id=$1',
          [admission.id],
        );
        assert.equal(dischargeCount.rows[0].count, 1);

        const finalState = await client.query(`
          SELECT a.status AS admission_status, e.status AS encounter_status,
                 d.id AS discharge_id, d.disposition, d.discharge_instructions,
                 count(ba.id)::integer AS assignment_count,
                 count(ba.id) FILTER (WHERE ba.status = 'active' AND ba.ends_at IS NULL)::integer AS active_assignment_count,
                 count(ba.id) FILTER (WHERE ba.status = 'completed' AND ba.ends_at IS NOT NULL)::integer AS completed_assignment_count
          FROM hms.admissions a
          JOIN hms.encounters e ON e.id = a.encounter_id
          JOIN hms.discharges d ON d.admission_id = a.id
          LEFT JOIN hms.bed_assignments ba ON ba.admission_id = a.id
          WHERE a.id = $1
          GROUP BY a.id, e.id, d.id, d.disposition, d.discharge_instructions
        `, [admission.id]);
        assert.deepEqual(finalState.rows[0], {
          admission_status: 'discharged',
          encounter_status: 'completed',
          discharge_id: discharge.id,
          disposition: 'home',
          discharge_instructions: 'Synthetic integration-test instructions',
          assignment_count: 2,
          active_assignment_count: 0,
          completed_assignment_count: 2,
        });

        const bedStates = await client.query(
          'SELECT id, operational_status FROM hms.beds WHERE id = ANY($1::uuid[]) ORDER BY id',
          [[sourceBed.id, destinationBed.id]],
        );
        assert.equal(bedStates.rowCount, 2);
        assert.ok(bedStates.rows.every((bed) => bed.operational_status === 'available'));

        const audit = await client.query(`
          SELECT action, entity_id, new_values->>'status' AS recorded_status
          FROM hms.audit_logs
          WHERE organization_id = $1
            AND entity_id = ANY($2::uuid[])
        `, [organizationId, [admission.id, initialAssignment.id, transfer.id, discharge.id]]);
        const auditKeys = audit.rows.map((row) => `${row.action}:${row.entity_id}:${row.recorded_status ?? ''}`);
        assert.ok(auditKeys.includes(`admission.created:${admission.id}:admitted`));
        assert.ok(auditKeys.includes(`bed_assignment.created:${initialAssignment.id}:active`));
        assert.ok(auditKeys.includes(`patient_transfer.created:${transfer.id}:requested`));
        assert.ok(auditKeys.includes(`patient_transfer.status_changed:${transfer.id}:completed`));
        assert.ok(auditKeys.includes(`admission.discharged:${discharge.id}:discharged`));

        return {
          admissionId: admission.id,
          transferId: transfer.id,
          dischargeId: discharge.id,
          assignmentCount: finalState.rows[0].assignment_count,
          auditEventCount: audit.rowCount,
        };
      } finally {
        if (pool) await pool.end();
        if (previousPool === undefined) delete globalForDatabase.pgPool;
        else globalForDatabase.pgPool = previousPool;
      }
    } });

    assert.equal(replay.cleaned, true);
    assert.equal(replay.result.assignmentCount, 2);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
  }
});
