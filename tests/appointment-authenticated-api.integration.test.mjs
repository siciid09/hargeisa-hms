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
const signingKeyId = 'appointment-local-integration-key';
const { privateKey, publicKey } = await generateKeyPair('ES256');
const publicJwk = { ...await exportJWK(publicKey), kid: signingKeyId, alg: 'ES256', use: 'sig' };
const originalSupabaseUrl = process.env.SUPABASE_URL;
const localJwksServer = createServer((request, response) => {
  if (request.url !== '/auth/v1/.well-known/jwks.json') {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify({ keys: [publicJwk] }));
});

await new Promise((resolve, reject) => {
  localJwksServer.once('error', reject);
  localJwksServer.listen(0, '127.0.0.1', resolve);
});
const localJwksBase = `http://127.0.0.1:${localJwksServer.address().port}`;
process.env.SUPABASE_URL = localJwksBase;

after(async () => {
  await new Promise((resolve, reject) => localJwksServer.close((error) => error ? reject(error) : resolve()));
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

async function invokeCreateAppointment(route, authUserId, body) {
  const token = await signedToken(authUserId);
  return route.POST(new Request('http://127.0.0.1/api/v1/appointments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  }));
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, {
  organizationId,
  authUserId,
  appUserId,
  staffId,
  roleId,
  grants,
  facilityId = null,
  departmentId = null,
}) {
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `appt-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Appointment Actor','active')`,
    [staffId, organizationId, appUserId, `APPT-S-${staffId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [roleId, organizationId, `appointment-${roleId.slice(0, 8)}`, 'Synthetic Appointment API Role'],
  );
  const insertedGrants = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
    [roleId, grants],
  );
  assert.equal(insertedGrants.rowCount, grants.length, 'clean-install replay must register every requested appointment permission');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
     VALUES($1,$2,true,$3,$4)`,
    [appUserId, roleId, facilityId, departmentId],
  );
  return { authUserId, appUserId, staffId, roleId };
}

test('appointment creation API verifies JWT, scoped RBAC, organization boundary, sequence, and audit attribution', {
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

      // Run standalone so the route and its service modules initialize a pool
      // only after DATABASE_URL points at this helper-created disposable DB.
      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const route = await import('../src/app/api/v1/appointments/route.ts');
        const appointments = await import('../src/modules/appointments/appointment.service.ts');

        const organizationA = id();
        const organizationB = id();
        const facilityA = id();
        const facilityB = id();
        const departmentA = id();
        const departmentB = id();
        const locationA = id();
        const providerStaffId = id();
        const authorized = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const concurrentAuthorized = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const missingPermission = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const organizationBActor = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const patients = [id(), id(), id(), id(), id()];
        const slotDate = new Date();
        slotDate.setUTCHours(0, 0, 0, 0);
        slotDate.setUTCDate(slotDate.getUTCDate() + 2);
        const scheduledDate = slotDate.toISOString().slice(0, 10);

        const permissionCatalog = await client.query(
          'SELECT code,name,module,description FROM hms.permissions WHERE code=$1',
          ['appointments.create'],
        );
        assert.deepEqual(permissionCatalog.rows, [{
          code: 'appointments.create',
          name: 'Create Appointments',
          module: 'appointments',
          description: 'Allows creating appointments',
        }], 'clean-install replay must register the authoritative appointments.create catalog record');

        await client.query(`INSERT INTO hms.organizations(id,name,timezone) VALUES
          ($1,$2,'UTC'),($3,$4,'UTC')`, [
          organizationA, `Synthetic Appointment A ${organizationA}`,
          organizationB, `Synthetic Appointment B ${organizationB}`,
        ]);
        await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES
          ($1,$2,$3,'Synthetic Appointment Facility A',true),
          ($4,$5,$6,'Synthetic Appointment Facility B',true)`, [
          facilityA, organizationA, `APPT-${facilityA.slice(0, 8)}`,
          facilityB, organizationB, `APPT-${facilityB.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.departments(id,facility_id,code,name,department_type,active) VALUES
          ($1,$2,$3,'Synthetic Outpatient Department A','outpatient',true),
          ($4,$5,$6,'Synthetic Outpatient Department B','outpatient',true)`, [
          departmentA, facilityA, `APPT-D-${departmentA.slice(0, 8)}`,
          departmentB, facilityB, `APPT-D-${departmentB.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.locations(id,facility_id,department_id,code,name,location_type,active)
          VALUES($1,$2,$3,$4,'Synthetic Appointment Clinic','clinic',true)`, [
          locationA, facilityA, departmentA, `APPT-L-${locationA.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.staff(
          id,organization_id,employee_number,first_name,last_name,employment_status,professional_title
        ) VALUES($1,$2,$3,'Synthetic','Provider','active','Outpatient Provider')`, [
          providerStaffId, organizationA, `APPT-P-${providerStaffId.slice(0, 8)}`,
        ]);
        for (let index = 0; index < patients.length; index++) {
          await client.query(`INSERT INTO hms.patients(
            id,organization_id,medical_record_number,first_name,last_name,status,metadata
          ) VALUES($1,$2,$3,$4,'Appointment Patient','active','{}'::jsonb)`, [
            patients[index], organizationA, `APPT-MRN-${patients[index].slice(0, 8)}`,
            `Synthetic Patient ${index + 1}`,
          ]);
        }

        const actorA = await createIdentity(client, {
          organizationId: organizationA,
          ...authorized,
          grants: ['appointments.create'],
          facilityId: facilityA,
          departmentId: departmentA,
        });
        const concurrentActorA = await createIdentity(client, {
          organizationId: organizationA,
          ...concurrentAuthorized,
          grants: ['appointments.create'],
          facilityId: facilityA,
          departmentId: departmentA,
        });
        const noGrantActor = await createIdentity(client, {
          organizationId: organizationA,
          ...missingPermission,
          grants: [],
          facilityId: facilityA,
          departmentId: departmentA,
        });
        const actorB = await createIdentity(client, {
          organizationId: organizationB,
          ...organizationBActor,
          grants: ['appointments.create'],
        });

        await client.query(`INSERT INTO hms.provider_schedules(
          staff_id,department_id,location_id,weekday,starts_time,ends_time,
          effective_from,slot_minutes,active
        ) VALUES($1,$2,$3,$4,'00:00','23:30',$5::date,30,true)`, [
          providerStaffId, departmentA, locationA, slotDate.getUTCDay(), scheduledDate,
        ]);
        const availability = await appointments.getAvailabilityService(organizationA, {
          providerStaffId,
          facilityId: facilityA,
          departmentId: departmentA,
          date: scheduledDate,
        });
        assert.equal(availability.scheduleConfigured, true);
        assert.ok(availability.slots.length >= 3, 'the synthetic schedule must provide separate valid slots for each API case');
        const slots = availability.slots.slice(0, 3);
        const bodyFor = (patientId, slot) => ({
          facilityId: facilityA,
          patientId,
          departmentId: departmentA,
          providerStaffId,
          locationId: slot.locationId,
          appointmentType: 'first_visit',
          reason: 'Synthetic authenticated appointment API integration test',
          scheduledDate,
          scheduledStart: slot.start,
          scheduledEnd: slot.end,
        });

        const snapshot = async () => {
          const appointmentRows = await client.query(`SELECT a.id,a.facility_id,a.patient_id,a.department_id,a.provider_staff_id,a.location_id,
                a.appointment_type,a.status,a.scheduled_start::text,a.scheduled_end::text,
                a.created_by,a.metadata->>'appointmentReference' AS appointment_reference,f.organization_id
              FROM hms.appointments a JOIN hms.facilities f ON f.id=a.facility_id
              WHERE f.organization_id=$1 ORDER BY a.id`, [organizationA]);
          const sequenceRows = await client.query(`SELECT sequence_key,prefix,next_value::text,padding,reset_period
              FROM hms.number_sequences WHERE organization_id=$1 AND facility_id=$2 AND sequence_key='APPT'
              ORDER BY sequence_key`, [organizationA, facilityA]);
          const auditRows = await client.query(`SELECT id::text,organization_id,user_id,patient_id,action,entity_type,entity_id,old_values,new_values
              FROM hms.audit_logs WHERE organization_id=$1 AND entity_type='appointments'
              ORDER BY id`, [organizationA]);
          return { appointments: appointmentRows.rows, sequence: sequenceRows.rows, audit: auditRows.rows };
        };

        const created = await readResponse(await invokeCreateAppointment(route, actorA.authUserId, bodyFor(patients[0], slots[0])));
        assert.equal(created.status, 201);
        assert.equal(created.body.success, true);
        assert.equal(created.body.data.status, 'booked');
        assert.equal(created.body.data.facilityId, facilityA);
        assert.equal(created.body.data.patientId, patients[0]);
        assert.equal(created.body.data.departmentId, departmentA);
        assert.equal(created.body.data.providerStaffId, providerStaffId);
        assert.equal(created.body.data.locationId, locationA);
        assert.equal(new Date(created.body.data.scheduledStart).getTime(), new Date(slots[0].start).getTime());
        assert.equal(new Date(created.body.data.scheduledEnd).getTime(), new Date(slots[0].end).getTime());
        assert.equal(created.body.data.appointmentReference, 'APT-000001');

        const persistedBooking = await client.query(`SELECT
            a.id,a.facility_id,a.patient_id,a.department_id,a.provider_staff_id,a.location_id,
            a.status,a.scheduled_start::text,a.scheduled_end::text,a.created_by,
            a.metadata->>'appointmentReference' AS appointment_reference,f.organization_id,p.organization_id AS patient_organization_id
          FROM hms.appointments a
          JOIN hms.facilities f ON f.id=a.facility_id
          JOIN hms.patients p ON p.id=a.patient_id
          WHERE a.id=$1`, [created.body.data.id]);
        assert.equal(persistedBooking.rowCount, 1);
        const persisted = persistedBooking.rows[0];
        assert.equal(persisted.facility_id, facilityA);
        assert.equal(persisted.patient_id, patients[0]);
        assert.equal(persisted.department_id, departmentA);
        assert.equal(persisted.provider_staff_id, providerStaffId);
        assert.equal(persisted.location_id, locationA);
        assert.equal(persisted.status, 'booked');
        assert.equal(persisted.created_by, actorA.appUserId);
        assert.equal(persisted.organization_id, organizationA);
        assert.equal(persisted.patient_organization_id, organizationA);
        assert.equal(persisted.appointment_reference, 'APT-000001');
        assert.equal(new Date(persisted.scheduled_start).getTime(), new Date(slots[0].start).getTime());
        assert.equal(new Date(persisted.scheduled_end).getTime(), new Date(slots[0].end).getTime());

        const createdAudit = await client.query(`SELECT user_id,patient_id,action,entity_type,entity_id,old_values,new_values
          FROM hms.audit_logs WHERE organization_id=$1 AND entity_id=$2 AND action='APPOINTMENT_CREATED'`, [
          organizationA, created.body.data.id,
        ]);
        assert.deepEqual(createdAudit.rows, [{
          user_id: actorA.appUserId,
          patient_id: patients[0],
          action: 'APPOINTMENT_CREATED',
          entity_type: 'appointments',
          entity_id: created.body.data.id,
          old_values: null,
          new_values: {
            facilityId: facilityA,
            departmentId: departmentA,
            providerStaffId,
            scheduledStart: created.body.data.scheduledStart,
            scheduledEnd: created.body.data.scheduledEnd,
            status: 'booked',
          },
        }], 'appointment audit records the authenticated app user and created scheduling state');

        const beforeConcurrentBooking = await snapshot();
        const concurrentResponses = await Promise.all([
          invokeCreateAppointment(route, actorA.authUserId, bodyFor(patients[3], slots[1]))
            .then(readResponse),
          invokeCreateAppointment(route, concurrentActorA.authUserId, bodyFor(patients[4], slots[1]))
            .then(readResponse),
        ]);
        assert.deepEqual(
          concurrentResponses.map((response) => response.status).sort((left, right) => left - right),
          [201, 409],
          'concurrent requests for the same provider slot produce one booking and one slot conflict',
        );
        const concurrentWinner = concurrentResponses.find((response) => response.status === 201);
        const concurrentLoser = concurrentResponses.find((response) => response.status === 409);
        assert.ok(concurrentWinner);
        assert.ok(concurrentLoser);
        assert.equal(concurrentWinner.body.success, true);
        assert.equal(concurrentWinner.body.data.status, 'booked');
        assert.equal(concurrentLoser.body.success, false);
        assert.equal(concurrentLoser.body.error.code, 'ConflictError');
        assert.match(concurrentLoser.body.error.message, /slot is no longer available/i);

        const afterConcurrentBooking = await snapshot();
        const contestedAppointments = afterConcurrentBooking.appointments.filter((appointment) =>
          patients.slice(3).includes(appointment.patient_id));
        assert.equal(contestedAppointments.length, 1,
          'only the successful concurrent request persists an appointment');
        assert.equal(contestedAppointments[0].id, concurrentWinner.body.data.id);
        assert.equal(contestedAppointments[0].status, 'booked');
        assert.equal(contestedAppointments[0].provider_staff_id, providerStaffId);
        assert.equal(contestedAppointments[0].appointment_reference, 'APT-000002');
        assert.equal(new Date(contestedAppointments[0].scheduled_start).getTime(),
          new Date(slots[1].start).getTime());
        assert.equal(new Date(contestedAppointments[0].scheduled_end).getTime(),
          new Date(slots[1].end).getTime());
        assert.equal(afterConcurrentBooking.appointments.length, beforeConcurrentBooking.appointments.length + 1,
          'the losing request leaves no extra appointment row');
        assert.equal(afterConcurrentBooking.audit.length, beforeConcurrentBooking.audit.length + 1,
          'only the winning request writes an appointment audit event');
        assert.equal(afterConcurrentBooking.sequence.length, 1);
        assert.equal(beforeConcurrentBooking.sequence.length, 1);
        assert.equal(Number(afterConcurrentBooking.sequence[0].next_value),
          Number(beforeConcurrentBooking.sequence[0].next_value) + 1,
          'the appointment reference advances once for the single successful booking');
        const concurrentAudit = afterConcurrentBooking.audit.find((event) =>
          event.entity_id === concurrentWinner.body.data.id);
        const concurrentWinnerActor = concurrentWinner.body.data.patientId === patients[3] ? actorA : concurrentActorA;
        assert.ok(concurrentAudit, 'the winning appointment has its persisted audit event');
        assert.equal(concurrentAudit.action, 'APPOINTMENT_CREATED');
        assert.equal(concurrentAudit.organization_id, organizationA);
        assert.equal(concurrentAudit.user_id, concurrentWinnerActor.appUserId);
        assert.equal(concurrentAudit.patient_id, concurrentWinner.body.data.patientId);
        assert.equal(concurrentAudit.new_values.status, 'booked');
        assert.equal(contestedAppointments[0].created_by, concurrentWinnerActor.appUserId);
        assert.equal(afterConcurrentBooking.audit.some((event) =>
          patients.slice(3).includes(event.patient_id) && event.patient_id !== concurrentWinner.body.data.patientId), false,
        'the losing request leaves no audit event');

        const beforeMissingPermission = await snapshot();
        const denied = await readResponse(await invokeCreateAppointment(
          route,
          noGrantActor.authUserId,
          bodyFor(patients[1], slots[1]),
        ));
        assert.equal(denied.status, 403);
        assert.equal(denied.body.success, false);
        assert.equal(denied.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), beforeMissingPermission,
          'missing appointments.create must not insert an appointment, consume a reference, or add audit history');

        // Authorization validates that a requested facility belongs to the
        // authenticated organization before the appointment service runs.
        // Therefore an Organization B permission grant cannot authorize an
        // Organization A facility; the actual API response is 403, not the
        // service-level NotFound response.
        const beforeCrossOrganization = await snapshot();
        const crossOrganization = await readResponse(await invokeCreateAppointment(
          route,
          actorB.authUserId,
          bodyFor(patients[2], slots[2]),
        ));
        assert.equal(crossOrganization.status, 403);
        assert.equal(crossOrganization.body.success, false);
        assert.equal(crossOrganization.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), beforeCrossOrganization,
          'an Organization B user with an organization-wide grant cannot book at Organization A facility or mutate A appointment, sequence, or audit state');

        return {
          createdStatus: created.status,
          reference: created.body.data.appointmentReference,
          deniedStatus: denied.status,
          crossOrganizationStatus: crossOrganization.status,
          auditUserId: createdAudit.rows[0].user_id,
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

    assert.equal(replay.cleaned, true);
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.equal(replay.result.createdStatus, 201);
    assert.equal(replay.result.reference, 'APT-000001');
    assert.equal(replay.result.deniedStatus, 403);
    assert.equal(replay.result.crossOrganizationStatus, 403);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
