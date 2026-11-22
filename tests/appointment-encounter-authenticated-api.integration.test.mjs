import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import path from 'node:path';
import { after, test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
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
const signingKeyId = 'appointment-encounter-api-local-key';
const { privateKey, publicKey } = await generateKeyPair('ES256');
const publicJwk = { ...await exportJWK(publicKey), kid: signingKeyId, alg: 'ES256', use: 'sig' };
const originalSupabaseUrl = process.env.SUPABASE_URL;
const jwksServer = createServer((request, response) => {
  if (request.url !== '/auth/v1/.well-known/jwks.json') {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify({ keys: [publicJwk] }));
});

await new Promise((resolve, reject) => {
  jwksServer.once('error', reject);
  jwksServer.listen(0, '127.0.0.1', resolve);
});
const localJwksBase = `http://127.0.0.1:${jwksServer.address().port}`;
process.env.SUPABASE_URL = localJwksBase;

after(async () => {
  await new Promise((resolve, reject) => jwksServer.close((error) => error ? reject(error) : resolve()));
  if (originalSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = originalSupabaseUrl;
});

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('Unsupported psql directive in the approved schema artifact.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

async function signedToken(authUserId) {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: signingKeyId })
    .setIssuer(`${localJwksBase}/auth/v1`)
    .setAudience('authenticated')
    .setSubject(authUserId)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
}

async function invoke(route, authUserId, organizationId, body) {
  const token = await signedToken(authUserId);
  return route.POST(new Request('http://127.0.0.1/api/v1', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Organization-Id': organizationId,
    },
    body: JSON.stringify(body),
  }));
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, {
  organizationId,
  grants,
  facilityId,
  departmentId,
  label,
}) {
  const identity = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [identity.appUserId, identity.authUserId, `appt-enc-${identity.appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic',$5,'active')`,
    [identity.staffId, organizationId, identity.appUserId, `AE-S-${identity.staffId.slice(0, 8)}`, label],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [identity.roleId, organizationId, `appt-enc-${identity.roleId.slice(0, 8)}`, `Synthetic ${label} Role`],
  );
  const grantsResult = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
    [identity.roleId, grants],
  );
  assert.equal(grantsResult.rowCount, grants.length,
    'clean-install replay must register every permission granted to a synthetic role');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
     VALUES($1,$2,true,$3,$4)`,
    [identity.appUserId, identity.roleId, facilityId, departmentId],
  );
  return identity;
}

test('authenticated booked appointment creates a linked encounter with RBAC and organization isolation', {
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

      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const appointmentRoute = await import('../src/app/api/v1/appointments/route.ts');
        const encounterRoute = await import('../src/app/api/v1/encounters/route.ts');
        const appointmentService = await import('../src/modules/appointments/appointment.service.ts');

        const organizationA = id();
        const organizationB = id();
        const facilityA = id();
        const facilityB = id();
        const departmentA = id();
        const departmentB = id();
        const locationA = id();
        const providerStaffId = id();
        const patientAForSuccess = id();
        const patientAForDenial = id();
        const patientB = id();
        const slotDate = new Date();
        slotDate.setUTCHours(0, 0, 0, 0);
        slotDate.setUTCDate(slotDate.getUTCDate() + 2);
        const scheduledDate = slotDate.toISOString().slice(0, 10);

        const permissionCatalog = await client.query(
          'SELECT code,name,module,description FROM hms.permissions WHERE code=$1',
          ['encounters.create'],
        );
        assert.deepEqual(permissionCatalog.rows, [{
          code: 'encounters.create',
          name: 'Create Encounters',
          module: 'encounters',
          description: 'Allows creating encounters',
        }], 'clean-install replay must provide the authoritative encounters.create catalog record');

        await client.query(`INSERT INTO hms.organizations(id,name,timezone) VALUES
          ($1,$2,'UTC'),($3,$4,'UTC')`, [
          organizationA, `Synthetic Appointment Encounter A ${organizationA}`,
          organizationB, `Synthetic Appointment Encounter B ${organizationB}`,
        ]);
        await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES
          ($1,$2,$3,'Synthetic Encounter Facility A',true),
          ($4,$5,$6,'Synthetic Encounter Facility B',true)`, [
          facilityA, organizationA, `AE-${facilityA.slice(0, 8)}`,
          facilityB, organizationB, `AE-${facilityB.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.departments(id,facility_id,code,name,department_type,active) VALUES
          ($1,$2,$3,'Synthetic Encounter Department A','outpatient',true),
          ($4,$5,$6,'Synthetic Encounter Department B','outpatient',true)`, [
          departmentA, facilityA, `AE-D-${departmentA.slice(0, 8)}`,
          departmentB, facilityB, `AE-D-${departmentB.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.locations(id,facility_id,department_id,code,name,location_type,active)
          VALUES($1,$2,$3,$4,'Synthetic Encounter Clinic','clinic',true)`, [
          locationA, facilityA, departmentA, `AE-L-${locationA.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.staff(
          id,organization_id,employee_number,first_name,last_name,employment_status,professional_title
        ) VALUES($1,$2,$3,'Synthetic','Appointment Provider','active','Outpatient Provider')`, [
          providerStaffId, organizationA, `AE-P-${providerStaffId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.patients(
          id,organization_id,medical_record_number,first_name,last_name,status,metadata
        ) VALUES
          ($1,$2,$3,'Synthetic','Encounter Patient Success','active','{}'::jsonb),
          ($4,$2,$5,'Synthetic','Encounter Patient Denial','active','{}'::jsonb),
          ($6,$7,$8,'Synthetic','Encounter Patient B','active','{}'::jsonb)`, [
          patientAForSuccess, organizationA, `AE-MRN-${patientAForSuccess.slice(0, 8)}`,
          patientAForDenial, `AE-MRN-${patientAForDenial.slice(0, 8)}`,
          patientB, organizationB, `AE-MRN-${patientB.slice(0, 8)}`,
        ]);

        const actorA = await createIdentity(client, {
          organizationId: organizationA,
          grants: ['appointments.create', 'encounters.create'],
          facilityId: facilityA,
          departmentId: departmentA,
          label: 'Appointment Encounter Authorized Actor',
        });
        const missingEncounterPermission = await createIdentity(client, {
          organizationId: organizationA,
          grants: ['appointments.create'],
          facilityId: facilityA,
          departmentId: departmentA,
          label: 'Appointment Encounter Limited Actor',
        });
        const actorB = await createIdentity(client, {
          organizationId: organizationB,
          grants: ['encounters.create'],
          facilityId: facilityB,
          departmentId: departmentB,
          label: 'Appointment Encounter Organization B Actor',
        });

        await client.query(`INSERT INTO hms.provider_schedules(
          staff_id,department_id,location_id,weekday,starts_time,ends_time,
          effective_from,slot_minutes,active
        ) VALUES($1,$2,$3,$4,'00:00','23:30',$5::date,30,true)`, [
          providerStaffId, departmentA, locationA, slotDate.getUTCDay(), scheduledDate,
        ]);
        const availability = await appointmentService.getAvailabilityService(organizationA, {
          providerStaffId,
          facilityId: facilityA,
          departmentId: departmentA,
          date: scheduledDate,
        });
        assert.equal(availability.scheduleConfigured, true);
        assert.ok(availability.slots.length >= 2,
          'the synthetic schedule must provide separate valid slots for authorized and denied encounter cases');
        const slots = availability.slots.slice(0, 2);
        const appointmentBody = (patientId, slot) => ({
          facilityId: facilityA,
          patientId,
          departmentId: departmentA,
          providerStaffId,
          locationId: slot.locationId,
          appointmentType: 'first_visit',
          reason: 'Synthetic authenticated appointment-to-encounter integration test',
          scheduledDate,
          scheduledStart: slot.start,
          scheduledEnd: slot.end,
        });

        const bookedForSuccess = await readResponse(await invoke(
          appointmentRoute,
          actorA.authUserId,
          organizationA,
          appointmentBody(patientAForSuccess, slots[0]),
        ));
        assert.equal(bookedForSuccess.status, 201);
        assert.equal(bookedForSuccess.body.success, true);
        assert.equal(bookedForSuccess.body.data.status, 'booked');
        assert.equal(bookedForSuccess.body.data.patientId, patientAForSuccess);

        const bookedForDeniedAttempt = await readResponse(await invoke(
          appointmentRoute,
          missingEncounterPermission.authUserId,
          organizationA,
          appointmentBody(patientAForDenial, slots[1]),
        ));
        assert.equal(bookedForDeniedAttempt.status, 201);
        assert.equal(bookedForDeniedAttempt.body.data.status, 'booked');

        const encounterBody = (appointmentId, patientId, options = {}) => ({
          facilityId: options.facilityId ?? facilityA,
          patientId,
          appointmentId,
          encounterType: 'outpatient',
          serviceType: 'primary-care',
          departmentId: options.departmentId ?? departmentA,
          ...(options.locationId === false ? {} : { locationId: options.locationId ?? locationA }),
          ...(options.attendingStaffId === false ? {} : { attendingStaffId: options.attendingStaffId ?? providerStaffId }),
          status: 'planned',
          reasonForVisit: 'Synthetic booked appointment linked to a planned encounter',
        });

        const createdEncounter = await readResponse(await invoke(
          encounterRoute,
          actorA.authUserId,
          organizationA,
          encounterBody(bookedForSuccess.body.data.id, patientAForSuccess),
        ));
        assert.equal(createdEncounter.status, 201);
        assert.equal(createdEncounter.body.success, true);
        assert.equal(createdEncounter.body.data.appointmentId, bookedForSuccess.body.data.id);
        assert.equal(createdEncounter.body.data.patientId, patientAForSuccess);
        assert.equal(createdEncounter.body.data.facilityId, facilityA);
        assert.equal(createdEncounter.body.data.departmentId, departmentA);
        assert.equal(createdEncounter.body.data.status, 'planned');
        assert.equal(createdEncounter.body.data.encounterNumber, 'ENC-000001');
        assert.equal(createdEncounter.body.data.createdBy, actorA.appUserId);

        const persistedEncounterResult = await client.query(`SELECT
            e.id,e.facility_id,e.patient_id,e.appointment_id,e.encounter_number,e.encounter_type,
            e.service_type,e.department_id,e.location_id,e.attending_staff_id,e.status,e.reason_for_visit,
            e.started_at::text,e.ended_at::text,e.created_by,f.organization_id,p.organization_id AS patient_organization_id,
            a.status AS appointment_status,a.patient_id AS appointment_patient_id,a.facility_id AS appointment_facility_id
          FROM hms.encounters e
          JOIN hms.facilities f ON f.id=e.facility_id
          JOIN hms.patients p ON p.id=e.patient_id
          JOIN hms.appointments a ON a.id=e.appointment_id
          WHERE e.id=$1`, [createdEncounter.body.data.id]);
        assert.equal(persistedEncounterResult.rowCount, 1);
        const persistedEncounter = persistedEncounterResult.rows[0];
        assert.equal(persistedEncounter.facility_id, facilityA);
        assert.equal(persistedEncounter.patient_id, patientAForSuccess);
        assert.equal(persistedEncounter.appointment_id, bookedForSuccess.body.data.id);
        assert.equal(persistedEncounter.encounter_number, 'ENC-000001');
        assert.equal(persistedEncounter.encounter_type, 'outpatient');
        assert.equal(persistedEncounter.service_type, 'primary-care');
        assert.equal(persistedEncounter.department_id, departmentA);
        assert.equal(persistedEncounter.location_id, locationA);
        assert.equal(persistedEncounter.attending_staff_id, providerStaffId);
        assert.equal(persistedEncounter.status, 'planned');
        assert.equal(persistedEncounter.started_at, null);
        assert.equal(persistedEncounter.ended_at, null);
        assert.equal(persistedEncounter.created_by, actorA.appUserId);
        assert.equal(persistedEncounter.organization_id, organizationA);
        assert.equal(persistedEncounter.patient_organization_id, organizationA);
        assert.equal(persistedEncounter.appointment_status, 'booked');
        assert.equal(persistedEncounter.appointment_patient_id, patientAForSuccess);
        assert.equal(persistedEncounter.appointment_facility_id, facilityA);

        const encounterSequence = await client.query(`SELECT sequence_key,prefix,next_value::text,padding,reset_period
          FROM hms.number_sequences WHERE organization_id=$1 AND facility_id=$2 AND sequence_key='ENC'`, [
          organizationA, facilityA,
        ]);
        assert.deepEqual(encounterSequence.rows, [{
          sequence_key: 'ENC', prefix: 'ENC-', next_value: '2', padding: 6, reset_period: 'never',
        }], 'successful encounter creation consumes exactly the first facility encounter number');

        const encounterAudit = await client.query(`SELECT user_id,patient_id,action,entity_type,entity_id,encounter_id,old_values,new_values
          FROM hms.audit_logs WHERE organization_id=$1 AND entity_id=$2 AND action='ENCOUNTER_CREATED'`, [
          organizationA, createdEncounter.body.data.id,
        ]);
        assert.deepEqual(encounterAudit.rows, [{
          user_id: actorA.appUserId,
          patient_id: patientAForSuccess,
          action: 'ENCOUNTER_CREATED',
          entity_type: 'encounters',
          entity_id: createdEncounter.body.data.id,
          encounter_id: createdEncounter.body.data.id,
          old_values: null,
          new_values: { status: 'planned', encounterType: 'outpatient' },
        }], 'encounter audit records the authenticated application user and created lifecycle state');

        const snapshot = async () => {
          const organizations = [organizationA, organizationB];
          const facilities = [facilityA, facilityB];
          const encounters = await client.query(`SELECT e.id,e.facility_id,e.patient_id,e.appointment_id,e.encounter_number,e.encounter_type,
                e.service_type,e.department_id,e.location_id,e.attending_staff_id,e.status,e.priority,e.reason_for_visit,
                e.started_at::text,e.ended_at::text,e.discharge_disposition,e.created_by,e.metadata,e.created_at::text,e.updated_at::text,
                f.organization_id
              FROM hms.encounters e JOIN hms.facilities f ON f.id=e.facility_id
              WHERE f.organization_id=ANY($1::uuid[]) ORDER BY e.id`, [organizations]);
          const appointments = await client.query(`SELECT a.id,a.facility_id,a.patient_id,a.department_id,a.provider_staff_id,a.location_id,
                a.appointment_type,a.status,a.scheduled_start::text,a.scheduled_end::text,a.created_by,
                a.metadata,a.created_at::text,a.updated_at::text,f.organization_id
              FROM hms.appointments a JOIN hms.facilities f ON f.id=a.facility_id
              WHERE f.organization_id=ANY($1::uuid[]) ORDER BY a.id`, [organizations]);
          const sequences = await client.query(`SELECT organization_id,facility_id,sequence_key,prefix,next_value::text,padding,reset_period
              FROM hms.number_sequences WHERE organization_id=ANY($1::uuid[]) AND facility_id=ANY($2::uuid[])
                AND sequence_key=ANY(ARRAY['APPT','ENC']::text[])
              ORDER BY organization_id,facility_id,sequence_key`, [organizations, facilities]);
          const audits = await client.query(`SELECT id::text,organization_id::text,user_id::text,patient_id::text,action,entity_type,
                entity_id::text,encounter_id::text,old_values,new_values
              FROM hms.audit_logs WHERE organization_id=ANY($1::uuid[])
                AND entity_type=ANY(ARRAY['appointments','encounters']::text[])
              ORDER BY organization_id,id`, [organizations]);
          return {
            encounters: encounters.rows,
            appointments: appointments.rows,
            sequences: sequences.rows,
            audits: audits.rows,
          };
        };

        const beforeMissingPermission = await snapshot();
        const denied = await readResponse(await invoke(
          encounterRoute,
          missingEncounterPermission.authUserId,
          organizationA,
          encounterBody(bookedForDeniedAttempt.body.data.id, patientAForDenial),
        ));
        assert.equal(denied.status, 403);
        assert.equal(denied.body.success, false);
        assert.equal(denied.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), beforeMissingPermission,
          'missing encounters.create must not change encounter, appointment, sequence, or audit state');

        // The B actor has encounters.create at its own facility/department. Using
        // B's valid facility and patient while supplying A's appointment reaches
        // the encounter service's organization-and-patient-scoped appointment lookup.
        const beforeCrossOrganization = await snapshot();
        const crossOrganization = await readResponse(await invoke(
          encounterRoute,
          actorB.authUserId,
          organizationB,
          encounterBody(bookedForSuccess.body.data.id, patientB, {
            facilityId: facilityB,
            departmentId: departmentB,
            locationId: false,
            attendingStaffId: false,
          }),
        ));
        assert.equal(crossOrganization.status, 404);
        assert.equal(crossOrganization.body.success, false);
        assert.equal(crossOrganization.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), beforeCrossOrganization,
          'an Organization B caller cannot link an Organization A appointment or mutate either organization’s encounter, appointment, sequence, or audit state');

        const finalAppointmentState = await client.query(
          'SELECT status FROM hms.appointments WHERE id=$1',
          [bookedForSuccess.body.data.id],
        );
        assert.deepEqual(finalAppointmentState.rows, [{ status: 'booked' }],
          'creating the encounter leaves the source appointment in booked status');

        return {
          appointmentId: bookedForSuccess.body.data.id,
          encounterId: createdEncounter.body.data.id,
          encounterNumber: createdEncounter.body.data.encounterNumber,
          deniedStatus: denied.status,
          crossOrganizationStatus: crossOrganization.status,
        };
      } finally {
        if (pool) await pool.end().catch(() => {});
        if (previousPool === undefined) delete globalForDatabase.pgPool;
        else globalForDatabase.pgPool = previousPool;
        if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = originalDatabaseUrl;
        if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
        else process.env.DATABASE_CA_FILE = originalCaFile;
      }
    } });
    assert.equal(replay.cleaned, true, 'the run-owned disposable database must be removed');
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.match(replay.database, /^hms_migration_runner_test_[a-f0-9_]+$/);
    assert.equal(replay.result.deniedStatus, 403);
    assert.equal(replay.result.crossOrganizationStatus, 404);
  } finally {
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
  }
});
