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

register('./helpers/dietary-ts-loader.mjs', import.meta.url);

const id = () => randomUUID();

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('Unsupported psql directive in the approved schema artifact.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

test('patient registration persists and supports a scoped appointment booking', {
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

      // Run this test standalone: application services must initialize their
      // database pool only after the helper supplies this run's target URL.
      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const { patientService } = await import('../src/modules/patients/patient.service.ts');
        const appointments = await import('../src/modules/appointments/appointment.service.ts');

        const organizationA = id();
        const organizationB = id();
        const facilityA = id();
        const facilityB = id();
        const departmentA = id();
        const departmentB = id();
        const locationA = id();
        const authUserId = id();
        const appUserId = id();
        const providerStaffId = id();
        const slotDate = new Date();
        slotDate.setUTCDate(slotDate.getUTCDate() + 2);
        const scheduledDate = slotDate.toISOString().slice(0, 10);

        await client.query(`
          INSERT INTO hms.organizations(id,name,timezone) VALUES
            ($1,$2,'UTC'),($3,$4,'UTC')
        `, [
          organizationA,
          `Synthetic patient appointment A ${organizationA}`,
          organizationB,
          `Synthetic patient appointment B ${organizationB}`,
        ]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES
            ($1,$2,$3,'Synthetic Patient Appointment Facility A',true),
            ($4,$5,$6,'Synthetic Patient Appointment Facility B',true)
        `, [
          facilityA, organizationA, `PA-${facilityA.slice(0, 8)}`,
          facilityB, organizationB, `PB-${facilityB.slice(0, 8)}`,
        ]);
        await client.query(`
          INSERT INTO hms.departments(id,facility_id,code,name,department_type,active) VALUES
            ($1,$2,$3,'Synthetic Outpatient Department A','outpatient',true),
            ($4,$5,$6,'Synthetic Outpatient Department B','outpatient',true)
        `, [
          departmentA, facilityA, `PA-D-${departmentA.slice(0, 8)}`,
          departmentB, facilityB, `PB-D-${departmentB.slice(0, 8)}`,
        ]);
        await client.query(`
          INSERT INTO hms.locations(id,facility_id,department_id,code,name,location_type,active)
          VALUES($1,$2,$3,$4,'Synthetic Clinic A','clinic',true)
        `, [locationA, facilityA, departmentA, `PA-L-${locationA.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.app_users(id,auth_user_id,username,status)
          VALUES($1,$2,$3,'active')
        `, [appUserId, authUserId, `pa-${appUserId.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.staff(
            id,organization_id,user_id,employee_number,first_name,last_name,
            employment_status,professional_title
          ) VALUES($1,$2,$3,$4,'Synthetic','Provider A','active','Outpatient Provider')
        `, [providerStaffId, organizationA, appUserId, `PA-S-${providerStaffId.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.number_sequences(organization_id,sequence_key,prefix,next_value,padding)
          VALUES($1,'MRN',$2,1,6)
        `, [organizationA, `SYN-${organizationA.slice(0, 8)}-`]);
        await client.query(`
          INSERT INTO hms.provider_schedules(
            staff_id,department_id,location_id,weekday,starts_time,ends_time,
            effective_from,slot_minutes,active
          ) VALUES($1,$2,$3,$4,'00:00','23:30',$5::date,30,true)
        `, [providerStaffId, departmentA, locationA, slotDate.getUTCDay(), scheduledDate]);

        const patient = await patientService.registerPatient(organizationA, authUserId, {
          first_name: 'Synthetic Integration Patient',
          last_name: 'Appointment Test',
        });
        assert.ok(patient.id, 'registration returns the persisted patient identifier');

        const storedPatient = await client.query(`
          SELECT id,organization_id,medical_record_number,first_name,last_name,status
          FROM hms.patients WHERE id=$1
        `, [patient.id]);
        assert.equal(storedPatient.rowCount, 1);
        assert.equal(storedPatient.rows[0].organization_id, organizationA);
        assert.equal(storedPatient.rows[0].id, patient.id);
        assert.equal(storedPatient.rows[0].first_name, 'Synthetic Integration Patient');
        assert.equal(storedPatient.rows[0].status, 'active');

        const availability = await appointments.getAvailabilityService(organizationA, {
          providerStaffId,
          facilityId: facilityA,
          departmentId: departmentA,
          date: scheduledDate,
        });
        assert.equal(availability.scheduleConfigured, true);
        assert.ok(availability.slots.length > 0, 'the synthetic provider schedule yields a future available slot');
        const slot = availability.slots[0];
        const appointment = await appointments.createAppointmentService(organizationA, {
          facilityId: facilityA,
          patientId: patient.id,
          departmentId: departmentA,
          providerStaffId,
          locationId: slot.locationId,
          appointmentType: 'first_visit',
          reason: 'Synthetic registration-to-appointment integration test',
          scheduledDate,
          scheduledStart: slot.start,
          scheduledEnd: slot.end,
        }, authUserId);
        assert.equal(appointment.patientId, patient.id);
        assert.equal(appointment.status, 'booked');

        const persistedBooking = await client.query(`
          SELECT p.id AS patient_id,p.organization_id AS patient_organization_id,
                 a.id AS appointment_id,a.patient_id AS appointment_patient_id,
                 a.status AS appointment_status,f.organization_id AS facility_organization_id
          FROM hms.appointments a
          JOIN hms.patients p ON p.id=a.patient_id
          JOIN hms.facilities f ON f.id=a.facility_id
          WHERE a.id=$1 AND p.id=$2
        `, [appointment.id, patient.id]);
        assert.equal(persistedBooking.rowCount, 1);
        assert.deepEqual(persistedBooking.rows[0], {
          patient_id: patient.id,
          patient_organization_id: organizationA,
          appointment_id: appointment.id,
          appointment_patient_id: patient.id,
          appointment_status: 'booked',
          facility_organization_id: organizationA,
        });

        const patientAudit = await client.query(`
          SELECT count(*)::integer AS count FROM hms.audit_logs
          WHERE organization_id=$1 AND patient_id=$2 AND action='PATIENT_REGISTERED'
        `, [organizationA, patient.id]);
        const appointmentAudit = await client.query(`
          SELECT count(*)::integer AS count FROM hms.audit_logs
          WHERE organization_id=$1 AND entity_id=$2 AND action='APPOINTMENT_CREATED'
        `, [organizationA, appointment.id]);
        assert.equal(patientAudit.rows[0].count, 1, 'patient registration audit is persisted');
        assert.equal(appointmentAudit.rows[0].count, 1, 'appointment creation audit is persisted');

        await assert.rejects(
          appointments.createAppointmentService(organizationB, {
            facilityId: facilityB,
            patientId: patient.id,
            departmentId: departmentB,
            providerStaffId,
            appointmentType: 'first_visit',
            reason: 'Synthetic cross-organization rejection test',
            scheduledDate,
            scheduledStart: slot.start,
            scheduledEnd: slot.end,
          }, authUserId),
          /selected patient was not found in this organization/i,
          'the Organization B service call cannot book Organization A patient data',
        );

        const rejectedBooking = await client.query(`
          SELECT count(*)::integer AS count
          FROM hms.appointments a
          JOIN hms.facilities f ON f.id=a.facility_id
          WHERE f.organization_id=$1 AND a.patient_id=$2
        `, [organizationB, patient.id]);
        assert.equal(rejectedBooking.rows[0].count, 0, 'the rejected cross-organization operation creates no appointment');

        return {
          patientId: patient.id,
          appointmentId: appointment.id,
          patientAuditCount: patientAudit.rows[0].count,
          appointmentAuditCount: appointmentAudit.rows[0].count,
          crossOrganizationAppointments: rejectedBooking.rows[0].count,
        };
      } finally {
        try {
          if (pool) await pool.end();
        } finally {
          if (previousPool === undefined) delete globalForDatabase.pgPool;
          else globalForDatabase.pgPool = previousPool;
        }
      }
    } });

    assert.equal(replay.cleaned, true, 'the disposable database is removed after the integration run');
    assert.equal(replay.result.patientAuditCount, 1);
    assert.equal(replay.result.appointmentAuditCount, 1);
    assert.equal(replay.result.crossOrganizationAppointments, 0);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
  }
});
