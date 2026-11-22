import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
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

// Register the existing TypeScript/@ alias loader for this test's dynamic
// application-service imports, even when Node is launched without --loader.
register('./helpers/dietary-ts-loader.mjs', import.meta.url);

const id = () => randomUUID();

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('Unsupported psql directive in the approved schema artifact.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

test('appointment links to an encounter and an Imaging request through verified report persistence', {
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

      // This test must be run as a standalone Node test process. Application
      // modules are imported only after DATABASE_URL points at this run's target.
      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const appointments = await import('../src/modules/appointments/appointment.service.ts');
        const encounters = await import('../src/modules/encounters/encounter.service.ts');
        const serviceRequests = await import('../src/modules/service-requests/service-request.service.ts');
        const imaging = await import('../src/modules/imaging-workflow/imaging-workflow.service.ts');

        const organizationId = id();
        const facilityId = id();
        const departmentId = id();
        const locationId = id();
        const patientId = id();
        const authUserId = id();
        const appUserId = id();
        const providerStaffId = id();
        const slotDate = new Date();
        slotDate.setUTCDate(slotDate.getUTCDate() + 1);
        const scheduledDate = slotDate.toISOString().slice(0, 10);

        await client.query('INSERT INTO hms.organizations(id,name,timezone) VALUES($1,$2,$3)', [
          organizationId,
          `Synthetic appointment imaging ${organizationId}`,
          'UTC',
        ]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active)
          VALUES($1,$2,$3,$4,true)
        `, [facilityId, organizationId, `AI-${facilityId.slice(0, 8)}`, 'Synthetic imaging facility']);
        await client.query(`
          INSERT INTO hms.departments(id,facility_id,code,name,department_type,active)
          VALUES($1,$2,$3,$4,'outpatient',true)
        `, [departmentId, facilityId, `AI-D-${departmentId.slice(0, 8)}`, 'Synthetic outpatient department']);
        await client.query(`
          INSERT INTO hms.locations(id,facility_id,department_id,code,name,location_type,active)
          VALUES($1,$2,$3,$4,$5,'clinic',true)
        `, [locationId, facilityId, departmentId, `AI-L-${locationId.slice(0, 8)}`, 'Synthetic clinic location']);
        await client.query(`
          INSERT INTO hms.app_users(id,auth_user_id,username,status)
          VALUES($1,$2,$3,'active')
        `, [appUserId, authUserId, `ai-${appUserId.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.staff(
            id,organization_id,user_id,employee_number,first_name,last_name,
            employment_status,professional_title
          ) VALUES($1,$2,$3,$4,'Synthetic','Imaging Provider','active','Radiology Provider')
        `, [providerStaffId, organizationId, appUserId, `AI-${providerStaffId.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name)
          VALUES($1,$2,$3,'Synthetic','Imaging Patient')
        `, [patientId, organizationId, `AI-MRN-${patientId}`]);
        await client.query(`
          INSERT INTO hms.provider_schedules(
            staff_id,department_id,location_id,weekday,starts_time,ends_time,
            effective_from,slot_minutes,active
          ) VALUES($1,$2,$3,$4,'09:00','11:00',$5::date,30,true)
        `, [providerStaffId, departmentId, locationId, slotDate.getUTCDay(), scheduledDate]);

        const availability = await appointments.getAvailabilityService(organizationId, {
          providerStaffId,
          facilityId,
          departmentId,
          date: scheduledDate,
        });
        assert.equal(availability.scheduleConfigured, true);
        assert.ok(availability.slots.length > 0, 'the synthetic provider schedule exposes a future available slot');
        const slot = availability.slots[0];

        const appointment = await appointments.createAppointmentService(organizationId, {
          facilityId,
          patientId,
          departmentId,
          providerStaffId,
          locationId: slot.locationId,
          appointmentType: 'first_visit',
          reason: 'Synthetic integration test appointment',
          scheduledDate,
          scheduledStart: slot.start,
          scheduledEnd: slot.end,
        }, authUserId);
        assert.equal(appointment.status, 'booked');
        const storedAppointment = await client.query(`
          SELECT id,facility_id,patient_id,department_id,provider_staff_id,location_id,status
          FROM hms.appointments WHERE id=$1 AND facility_id=$2
        `, [appointment.id, facilityId]);
        assert.equal(storedAppointment.rowCount, 1);
        assert.equal(storedAppointment.rows[0].patient_id, patientId);

        const encounter = await encounters.createEncounterService(organizationId, {
          facilityId,
          patientId,
          appointmentId: appointment.id,
          encounterNumber: `AI-ENC-${id()}`,
          encounterType: 'outpatient',
          serviceType: 'imaging',
          departmentId,
          locationId,
          attendingStaffId: providerStaffId,
          status: 'planned',
          reasonForVisit: 'Synthetic appointment-linked imaging encounter',
        }, authUserId);
        const storedEncounter = await client.query(`
          SELECT id,appointment_id,facility_id,patient_id,status
          FROM hms.encounters WHERE id=$1
        `, [encounter.id]);
        assert.deepEqual(storedEncounter.rows[0], {
          id: encounter.id,
          appointment_id: appointment.id,
          facility_id: facilityId,
          patient_id: patientId,
          status: 'planned',
        });

        const request = await serviceRequests.createServiceRequestService(organizationId, {
          facilityId,
          patientId,
          encounterId: encounter.id,
          requestNumber: `AI-SR-${id()}`,
          requestType: 'imaging',
          category: 'imaging',
          serviceCode: 'SYN-IMAGING',
          serviceName: 'Synthetic imaging examination',
          status: 'active',
          intent: 'order',
          priority: 'routine',
          requestedByStaffId: providerStaffId,
          requestedDepartmentId: departmentId,
          performerDepartmentId: departmentId,
        });
        assert.equal(request.encounterId, encounter.id);

        const order = await imaging.createImagingOrder(organizationId, authUserId, {
          serviceRequestId: request.id,
          modality: 'synthetic',
          bodySite: 'synthetic test site',
        });
        const scheduledAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
        const scheduledOrder = await imaging.scheduleImagingOrder(organizationId, authUserId, order.id, { scheduledAt });
        assert.equal(scheduledOrder.status, 'scheduled');
        assert.equal((await imaging.startImagingOrder(organizationId, authUserId, order.id)).status, 'in_progress');
        assert.equal((await imaging.performImagingOrder(organizationId, authUserId, order.id)).status, 'performed');

        const study = await imaging.createImagingStudy(organizationId, authUserId, {
          imagingOrderId: order.id,
          accessionNumber: `SYN-${id()}`,
          modality: 'synthetic',
        });
        const report = await imaging.createImagingReport(organizationId, authUserId, {
          imagingStudyId: study.id,
          findings: 'Synthetic non-clinical finding for integration verification.',
          impression: 'Synthetic non-clinical impression for integration verification.',
        });
        assert.equal(report.status, 'draft');
        assert.equal((await imaging.markReportPreliminary(organizationId, authUserId, report.id)).status, 'preliminary');
        const verifiedReport = await imaging.verifyImagingReport(organizationId, authUserId, report.id);
        assert.equal(verifiedReport.status, 'verified');
        assert.equal(verifiedReport.orderCompleted, true);

        const persisted = await client.query(`
          SELECT a.status AS appointment_status,
                 e.appointment_id,e.patient_id AS encounter_patient_id,e.facility_id AS encounter_facility_id,e.status AS encounter_status,
                 sr.patient_id AS request_patient_id,sr.encounter_id AS request_encounter_id,sr.request_type,sr.status AS request_status,
                 io.service_request_id,io.patient_id AS order_patient_id,io.encounter_id AS order_encounter_id,io.status AS order_status,
                 ims.imaging_order_id,ims.patient_id AS study_patient_id,ims.status AS study_status,
                 ir.imaging_order_id AS report_order_id,ir.imaging_study_id AS report_study_id,
                 ir.patient_id AS report_patient_id,ir.encounter_id AS report_encounter_id,ir.status AS report_status
          FROM hms.appointments a
          JOIN hms.encounters e ON e.appointment_id=a.id
          JOIN hms.service_requests sr ON sr.encounter_id=e.id
          JOIN hms.imaging_orders io ON io.service_request_id=sr.id
          JOIN hms.imaging_studies ims ON ims.imaging_order_id=io.id
          JOIN hms.imaging_reports ir ON ir.imaging_study_id=ims.id
          WHERE a.id=$1 AND e.id=$2 AND sr.id=$3 AND io.id=$4 AND ims.id=$5 AND ir.id=$6
        `, [appointment.id, encounter.id, request.id, order.id, study.id, report.id]);
        assert.equal(persisted.rowCount, 1, 'all service-created records persist as one linked episode');
        assert.deepEqual(persisted.rows[0], {
          appointment_status: 'booked',
          appointment_id: appointment.id,
          encounter_patient_id: patientId,
          encounter_facility_id: facilityId,
          encounter_status: 'planned',
          request_patient_id: patientId,
          request_encounter_id: encounter.id,
          request_type: 'imaging',
          request_status: 'active',
          service_request_id: request.id,
          order_patient_id: patientId,
          order_encounter_id: encounter.id,
          order_status: 'completed',
          imaging_order_id: order.id,
          study_patient_id: patientId,
          study_status: 'reported',
          report_order_id: order.id,
          report_study_id: study.id,
          report_patient_id: patientId,
          report_encounter_id: encounter.id,
          report_status: 'verified',
        });

        const auditedIds = [appointment.id, order.id, study.id, report.id];
        const audit = await client.query(`
          SELECT action,entity_type,entity_id
          FROM hms.audit_logs
          WHERE organization_id=$1 AND entity_id=ANY($2::uuid[])
        `, [organizationId, auditedIds]);
        const auditKeys = new Set(audit.rows.map((row) => `${row.action}:${row.entity_type}:${row.entity_id}`));
        for (const [action, entityType, entityId] of [
          ['APPOINTMENT_CREATED', 'appointments', appointment.id],
          ['RADIOLOGY_ORDER_CREATED', 'imaging_orders', order.id],
          ['RADIOLOGY_ORDER_SCHEDULED', 'imaging_orders', order.id],
          ['RADIOLOGY_ORDER_STARTED', 'imaging_orders', order.id],
          ['RADIOLOGY_ORDER_PERFORMED', 'imaging_orders', order.id],
          ['RADIOLOGY_STUDY_CREATED', 'imaging_studies', study.id],
          ['RADIOLOGY_REPORT_CREATED', 'imaging_reports', report.id],
          ['RADIOLOGY_REPORT_PRELIMINARY', 'imaging_reports', report.id],
          ['RADIOLOGY_ORDER_COMPLETED', 'imaging_orders', order.id],
          ['RADIOLOGY_REPORT_VERIFIED', 'imaging_reports', report.id],
        ]) {
          assert.ok(auditKeys.has(`${action}:${entityType}:${entityId}`), `audit event ${action} is persisted`);
        }

        return {
          appointmentId: appointment.id,
          encounterId: encounter.id,
          requestId: request.id,
          orderId: order.id,
          studyId: study.id,
          reportId: report.id,
          auditEventCount: audit.rowCount,
        };
      } finally {
        if (pool) await pool.end();
        if (previousPool === undefined) delete globalForDatabase.pgPool;
        else globalForDatabase.pgPool = previousPool;
      }
    } });

    assert.equal(replay.cleaned, true, 'the disposable database is removed after the integration run');
    assert.ok(replay.result.auditEventCount >= 10);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
