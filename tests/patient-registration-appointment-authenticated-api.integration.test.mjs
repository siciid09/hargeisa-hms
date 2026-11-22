import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import path from 'node:path';
import { after, test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createEmergencyNextProcess } from './helpers/emergency-triage-next-process.cjs';
import {
  summarizePatientVisitResponseCloseTiming,
  verifyPatientVisitContinuityInBrowser,
} from './helpers/patient-visit-continuity-browser.cjs';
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
const signingKeyId = 'patient-registration-appointment-api-local-key';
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

async function invoke(route, authUserId, organizationId, body, { params, pathname = '/api/v1' } = {}) {
  const token = await signedToken(authUserId);
  const request = new Request(`http://127.0.0.1${pathname}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Organization-Id': organizationId,
    },
    body: JSON.stringify(body),
  });
  return params ? route.POST(request, { params: Promise.resolve(params) }) : route.POST(request);
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, organizationId, grants) {
  const identity = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [identity.appUserId, identity.authUserId, `reg-appt-${identity.appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Registration Appointment Actor','active')`,
    [identity.staffId, organizationId, identity.appUserId, `REG-APPT-${identity.staffId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,'Synthetic Registration Appointment Role',true,false)`,
    [identity.roleId, organizationId, `reg-appt-${identity.roleId.slice(0, 8)}`],
  );
  const permissions = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
    [identity.roleId, grants],
  );
  assert.equal(permissions.rowCount, grants.length,
    'clean-install replay must provide all granted permission catalog entries');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active) VALUES($1,$2,true)`,
    [identity.appUserId, identity.roleId],
  );
  return identity;
}

test('authenticated patient registration flows into appointment booking, encounter creation, and verified Laboratory result through real API routes', {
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
      onCleanupReceipt: (receipt) => {
        console.log(`PATIENT_VISIT_CONTINUITY_CLEANUP_RECEIPT=${JSON.stringify(receipt)}`);
      },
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

      process.env.DATABASE_URL = targetUrl;
      const caFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(caFile)) process.env.DATABASE_CA_FILE = caFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const patientRoute = await import('../src/app/api/v1/patients/route.ts');
        const appointmentRoute = await import('../src/app/api/v1/appointments/route.ts');
        const encounterRoute = await import('../src/app/api/v1/encounters/route.ts');
        const specimenRoute = await import('../src/app/api/v1/specimens/route.ts');
        const specimenActionRoute = await import('../src/app/api/v1/specimens/[specimenId]/[action]/route.ts');
        const labResultRoute = await import('../src/app/api/v1/lab-results/route.ts');
        const labResultActionRoute = await import('../src/app/api/v1/lab-results/[labResultId]/[action]/route.ts');
        const appointmentService = await import('../src/modules/appointments/appointment.service.ts');

        const organizationA = id();
        const organizationB = id();
        const facilityA = id();
        const departmentA = id();
        const locationA = id();
        const providerStaffId = id();
        const mrnSequenceStart = 23;
        const mrnPrefixA = `SYN-${organizationA.slice(0, 8)}-`;
        const mrnPrefixB = `SYN-${organizationB.slice(0, 8)}-`;

        const catalog = await client.query(
          `SELECT code,name,module,description FROM hms.permissions
           WHERE code=ANY($1::text[]) ORDER BY code`,
          [[
            'patients.create', 'appointments.create', 'encounters.create', 'lab_orders.create',
            'lab_orders.submit', 'lab_orders.update', 'specimens.create', 'specimens.update',
            'specimens.process', 'lab_results.create', 'lab_results.update', 'lab_results.verify',
          ]],
        );
        assert.deepEqual(catalog.rows, [
          {
            code: 'appointments.create',
            name: 'Create Appointments',
            module: 'appointments',
            description: 'Allows creating appointments',
          },
          {
            code: 'encounters.create',
            name: 'Create Encounters',
            module: 'encounters',
            description: 'Allows creating encounters',
          },
          {
            code: 'lab_orders.create',
            name: 'Create Laboratory Orders',
            module: 'laboratory',
            description: 'Synthetic clean-install migration prerequisite',
          },
          {
            code: 'lab_orders.submit',
            name: 'Submit Laboratory Orders',
            module: 'laboratory',
            description: 'Submit a draft laboratory order',
          },
          {
            code: 'lab_orders.update',
            name: 'Update Laboratory Orders',
            module: 'laboratory',
            description: 'Update laboratory orders',
          },
          {
            code: 'lab_results.create',
            name: 'Create Laboratory Results',
            module: 'laboratory',
            description: 'Create laboratory results',
          },
          {
            code: 'lab_results.update',
            name: 'Update Laboratory Results',
            module: 'laboratory',
            description: 'Update laboratory results',
          },
          {
            code: 'lab_results.verify',
            name: 'Verify Laboratory Results',
            module: 'laboratory',
            description: 'Verify and finalize preliminary results',
          },
          {
            code: 'patients.create',
            name: 'Create Patients',
            module: 'patients',
            description: 'Allows creating patients',
          },
          {
            code: 'specimens.create',
            name: 'Create Specimens',
            module: 'laboratory',
            description: 'Create laboratory specimen records',
          },
          {
            code: 'specimens.process',
            name: 'Process Specimens',
            module: 'laboratory',
            description: 'Move a received specimen through processing',
          },
          {
            code: 'specimens.update',
            name: 'Update Specimens',
            module: 'laboratory',
            description: 'Update laboratory specimen records',
          },
        ], 'clean-install replay must register all existing permission definitions used by this workflow');

        await client.query(
          `INSERT INTO hms.organizations(id,name,timezone) VALUES
             ($1,$2,'UTC'),($3,$4,'UTC')`,
          [organizationA, `Synthetic Combined Workflow A ${organizationA}`, organizationB, `Synthetic Combined Workflow B ${organizationB}`],
        );
        const actor = await createIdentity(client, organizationA, [
          'patients.create', 'appointments.create', 'encounters.create', 'lab_orders.create',
          'lab_orders.submit', 'lab_orders.update', 'specimens.create', 'specimens.update',
          'specimens.process', 'lab_results.create', 'lab_results.update', 'lab_results.verify',
        ]);
        const profileReader = await createIdentity(client, organizationA, [
          'patients.read', 'appointments.read', 'encounters.read', 'lab_results.read',
        ]);
        const profileReaderResult = await client.query('SELECT username FROM hms.app_users WHERE id=$1', [profileReader.appUserId]);
        const profileReaderUsername = profileReaderResult.rows[0]?.username;
        assert.equal(typeof profileReaderUsername, 'string');
        const noPatientPermission = await createIdentity(client, organizationA, ['appointments.create']);
        const noAppointmentPermission = await createIdentity(client, organizationA, ['patients.create']);
        await client.query(
          `INSERT INTO hms.facilities(id,organization_id,code,name,active)
           VALUES($1,$2,$3,'Synthetic Combined Workflow Facility',true)`,
          [facilityA, organizationA, `REG-APPT-${facilityA.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.departments(id,facility_id,code,name,department_type,active)
           VALUES($1,$2,$3,'Synthetic Outpatient Department','outpatient',true)`,
          [departmentA, facilityA, `REG-APPT-D-${departmentA.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.locations(id,facility_id,department_id,code,name,location_type,active)
           VALUES($1,$2,$3,$4,'Synthetic Clinic','clinic',true)`,
          [locationA, facilityA, departmentA, `REG-APPT-L-${locationA.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.staff(id,organization_id,employee_number,first_name,last_name,employment_status,professional_title)
           VALUES($1,$2,$3,'Synthetic','Provider','active','Outpatient Provider')`,
          [providerStaffId, organizationA, `REG-APPT-P-${providerStaffId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.number_sequences(organization_id,sequence_key,prefix,next_value,padding)
           VALUES($1,'MRN',$2,$3,5),($4,'MRN',$5,$3,5)`,
          [organizationA, mrnPrefixA, mrnSequenceStart, organizationB, mrnPrefixB],
        );

        const slotDate = new Date();
        slotDate.setUTCHours(0, 0, 0, 0);
        slotDate.setUTCDate(slotDate.getUTCDate() + 2);
        const scheduledDate = slotDate.toISOString().slice(0, 10);
        await client.query(
          `INSERT INTO hms.provider_schedules(
             staff_id,department_id,location_id,weekday,starts_time,ends_time,effective_from,slot_minutes,active
           ) VALUES($1,$2,$3,$4,'00:00','23:30',$5::date,30,true)`,
          [providerStaffId, departmentA, locationA, slotDate.getUTCDay(), scheduledDate],
        );
        const availability = await appointmentService.getAvailabilityService(organizationA, {
          providerStaffId,
          facilityId: facilityA,
          departmentId: departmentA,
          date: scheduledDate,
        });
        assert.equal(availability.scheduleConfigured, true);
        assert.ok(availability.slots.length >= 3,
          'the synthetic provider schedule must offer distinct slots for booking and rejection cases');
        const slots = availability.slots.slice(0, 3);

        const patientSnapshot = async () => {
          const patients = await client.query(
              `SELECT id,organization_id,medical_record_number,first_name,last_name,status
               FROM hms.patients WHERE organization_id=ANY($1::uuid[]) ORDER BY organization_id,id`,
              [[organizationA, organizationB]],
            );
          const sequences = await client.query(
              `SELECT organization_id,sequence_key,prefix,next_value::text AS next_value,padding
               FROM hms.number_sequences WHERE organization_id=ANY($1::uuid[])
               AND facility_id IS NULL AND sequence_key='MRN' ORDER BY organization_id`,
              [[organizationA, organizationB]],
            );
          const audits = await client.query(
              `SELECT organization_id,user_id,patient_id,action,entity_type,entity_id,old_values,new_values
               FROM hms.audit_logs WHERE organization_id=ANY($1::uuid[]) ORDER BY organization_id,id`,
              [[organizationA, organizationB]],
            );
          return { patients: patients.rows, sequences: sequences.rows, audits: audits.rows };
        };

        const registrationBefore = await patientSnapshot();
        const deniedRegistration = await readResponse(await invoke(patientRoute, noPatientPermission.authUserId, organizationA, {
          first_name: 'Synthetic denied registration',
          last_name: 'Must Not Persist',
        }));
        assert.equal(deniedRegistration.status, 403);
        assert.equal(deniedRegistration.body.error.code, 'ForbiddenError');
        assert.deepEqual(await patientSnapshot(), registrationBefore,
          'missing patients.create leaves patient rows, MRN sequences, and audit history unchanged');

        const registration = await readResponse(await invoke(patientRoute, actor.authUserId, organizationA, {
          first_name: 'Synthetic Combined Workflow Patient',
          last_name: 'Authenticated Registration',
        }));
        assert.equal(registration.status, 201);
        assert.equal(registration.body.success, true);
        const patient = registration.body.data;
        const expectedMrn = `${mrnPrefixA}${String(mrnSequenceStart).padStart(5, '0')}`;
        assert.ok(patient.id);
        assert.equal(patient.medical_record_number, expectedMrn);
        assert.equal(patient.status, 'active');

        const patientRow = await client.query(
            `SELECT id,organization_id,medical_record_number,first_name,last_name,status
             FROM hms.patients WHERE id=$1`,
            [patient.id],
          );
        const mrnSequence = await client.query(
            `SELECT next_value::text AS next_value FROM hms.number_sequences
             WHERE organization_id=$1 AND facility_id IS NULL AND sequence_key='MRN'`,
            [organizationA],
          );
        const registrationAudit = await client.query(
            `SELECT organization_id,user_id,patient_id,action,entity_type,entity_id
             FROM hms.audit_logs WHERE organization_id=$1 AND patient_id=$2 AND action='PATIENT_REGISTERED'`,
            [organizationA, patient.id],
          );
        assert.deepEqual(patientRow.rows, [{
          id: patient.id,
          organization_id: organizationA,
          medical_record_number: expectedMrn,
          first_name: 'Synthetic Combined Workflow Patient',
          last_name: 'Authenticated Registration',
          status: 'active',
        }]);
        assert.equal(mrnSequence.rows[0].next_value, String(mrnSequenceStart + 1));
        assert.deepEqual(registrationAudit.rows, [{
          organization_id: organizationA,
          user_id: actor.appUserId,
          patient_id: patient.id,
          action: 'PATIENT_REGISTERED',
          entity_type: 'patients',
          entity_id: patient.id,
        }], 'registration audit is attributed to the authenticated application user');

        const appointmentSnapshot = async () => {
          const appointments = await client.query(
              `SELECT a.id,a.facility_id,a.patient_id,a.department_id,a.provider_staff_id,a.location_id,
                      a.status,a.scheduled_start::text,a.scheduled_end::text,a.created_by,
                      a.metadata->>'appointmentReference' AS appointment_reference,f.organization_id
               FROM hms.appointments a JOIN hms.facilities f ON f.id=a.facility_id
               WHERE f.organization_id=ANY($1::uuid[]) ORDER BY a.id`,
              [[organizationA, organizationB]],
            );
          const sequences = await client.query(
              `SELECT organization_id,facility_id,sequence_key,prefix,next_value::text AS next_value,padding,reset_period
               FROM hms.number_sequences WHERE organization_id=ANY($1::uuid[])
               AND sequence_key='APPT' ORDER BY organization_id,facility_id`,
              [[organizationA, organizationB]],
            );
          const audits = await client.query(
              `SELECT organization_id,user_id,patient_id,action,entity_type,entity_id,old_values,new_values
               FROM hms.audit_logs WHERE organization_id=ANY($1::uuid[]) ORDER BY organization_id,id`,
              [[organizationA, organizationB]],
            );
          return { appointments: appointments.rows, sequences: sequences.rows, audits: audits.rows };
        };
        const appointmentBody = (patientId, slot) => ({
          facilityId: facilityA,
          patientId,
          departmentId: departmentA,
          providerStaffId,
          locationId: slot.locationId,
          appointmentType: 'first_visit',
          reason: 'Synthetic authenticated registration-to-appointment workflow',
          scheduledDate,
          scheduledStart: slot.start,
          scheduledEnd: slot.end,
        });

        const beforeDeniedBooking = await appointmentSnapshot();
        const deniedBooking = await readResponse(await invoke(
          appointmentRoute, noAppointmentPermission.authUserId, organizationA,
          appointmentBody(patient.id, slots[1]),
        ));
        assert.equal(deniedBooking.status, 403);
        assert.equal(deniedBooking.body.error.code, 'ForbiddenError');
        assert.deepEqual(await appointmentSnapshot(), beforeDeniedBooking,
          'missing appointments.create leaves appointment rows, appointment sequence, and audit history unchanged');

        const booking = await readResponse(await invoke(
          appointmentRoute, actor.authUserId, organizationA, appointmentBody(patient.id, slots[0]),
        ));
        assert.equal(booking.status, 201);
        assert.equal(booking.body.success, true);
        assert.equal(booking.body.data.patientId, patient.id);
        assert.equal(booking.body.data.status, 'booked');
        assert.equal(booking.body.data.appointmentReference, 'APT-000001');
        assert.equal(booking.body.data.facilityId, facilityA);
        assert.equal(booking.body.data.departmentId, departmentA);

        const persistedAppointment = await client.query(
          `SELECT a.id,a.patient_id,a.status,a.created_by,a.metadata->>'appointmentReference' AS appointment_reference,
                  f.organization_id AS facility_organization_id,p.organization_id AS patient_organization_id
           FROM hms.appointments a
           JOIN hms.facilities f ON f.id=a.facility_id
           JOIN hms.patients p ON p.id=a.patient_id
           WHERE a.id=$1`,
          [booking.body.data.id],
        );
        assert.deepEqual(persistedAppointment.rows, [{
          id: booking.body.data.id,
          patient_id: patient.id,
          status: 'booked',
          created_by: actor.appUserId,
          appointment_reference: 'APT-000001',
          facility_organization_id: organizationA,
          patient_organization_id: organizationA,
        }], 'the booked appointment persists against the patient returned by registration');
        const appointmentAudit = await client.query(
          `SELECT user_id,patient_id,action,entity_type,entity_id
           FROM hms.audit_logs WHERE organization_id=$1 AND entity_id=$2 AND action='APPOINTMENT_CREATED'`,
          [organizationA, booking.body.data.id],
        );
        assert.deepEqual(appointmentAudit.rows, [{
          user_id: actor.appUserId,
          patient_id: patient.id,
          action: 'APPOINTMENT_CREATED',
          entity_type: 'appointments',
          entity_id: booking.body.data.id,
        }], 'appointment audit attribution uses the authenticated application user');

        const encounter = await readResponse(await invoke(encounterRoute, actor.authUserId, organizationA, {
          facilityId: facilityA,
          patientId: patient.id,
          appointmentId: booking.body.data.id,
          encounterType: 'outpatient',
          serviceType: 'primary-care',
          departmentId: departmentA,
          locationId: locationA,
          attendingStaffId: providerStaffId,
          status: 'planned',
          reasonForVisit: 'Synthetic registered patient appointment encounter',
        }));
        assert.equal(encounter.status, 201);
        assert.equal(encounter.body.success, true);
        assert.equal(encounter.body.data.patientId, patient.id);
        assert.equal(encounter.body.data.appointmentId, booking.body.data.id);
        assert.equal(encounter.body.data.facilityId, facilityA);
        assert.equal(encounter.body.data.departmentId, departmentA);
        assert.equal(encounter.body.data.status, 'planned');
        assert.equal(encounter.body.data.encounterNumber, 'ENC-000001');
        assert.equal(encounter.body.data.createdBy, actor.appUserId);

        const persistedEncounter = await client.query(
          `SELECT e.id,e.patient_id,e.appointment_id,e.facility_id,e.department_id,e.location_id,
                  e.attending_staff_id,e.encounter_number,e.status,e.created_by,
                  f.organization_id AS facility_organization_id,p.organization_id AS patient_organization_id,
                  a.status AS appointment_status,a.patient_id AS appointment_patient_id
           FROM hms.encounters e
           JOIN hms.facilities f ON f.id=e.facility_id
           JOIN hms.patients p ON p.id=e.patient_id
           JOIN hms.appointments a ON a.id=e.appointment_id
           WHERE e.id=$1`,
          [encounter.body.data.id],
        );
        assert.deepEqual(persistedEncounter.rows, [{
          id: encounter.body.data.id,
          patient_id: patient.id,
          appointment_id: booking.body.data.id,
          facility_id: facilityA,
          department_id: departmentA,
          location_id: locationA,
          attending_staff_id: providerStaffId,
          encounter_number: 'ENC-000001',
          status: 'planned',
          created_by: actor.appUserId,
          facility_organization_id: organizationA,
          patient_organization_id: organizationA,
          appointment_status: 'booked',
          appointment_patient_id: patient.id,
        }], 'the planned encounter persists against the registered patient and booked appointment');
        const encounterAudit = await client.query(
          `SELECT user_id,patient_id,action,entity_type,entity_id,encounter_id,old_values,new_values
           FROM hms.audit_logs WHERE organization_id=$1 AND entity_id=$2 AND action='ENCOUNTER_CREATED'`,
          [organizationA, encounter.body.data.id],
        );
        assert.deepEqual(encounterAudit.rows, [{
          user_id: actor.appUserId,
          patient_id: patient.id,
          action: 'ENCOUNTER_CREATED',
          entity_type: 'encounters',
          entity_id: encounter.body.data.id,
          encounter_id: encounter.body.data.id,
          old_values: null,
          new_values: { status: 'planned', encounterType: 'outpatient' },
        }], 'encounter audit attribution uses the authenticated application user');

        const serviceRequestId = id();
        const labTestId = id();
        await client.query(
          `INSERT INTO hms.lab_test_catalog(id,organization_id,code,name,specimen_type,active)
           VALUES($1,$2,$3,'Synthetic continuity test','Whole blood',true)`,
          [labTestId, organizationA, `REG-APPT-LAB-${labTestId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.service_requests(
             id,facility_id,patient_id,encounter_id,request_number,request_type,service_name,status,intent
           ) VALUES($1,$2,$3,$4,$5,'laboratory','Synthetic continuity test','active','order')`,
          [serviceRequestId, facilityA, patient.id, encounter.body.data.id,
            `REG-APPT-LAB-SR-${serviceRequestId.slice(0, 8)}`],
        );

        const labOrderRoute = await import('../src/app/api/v1/lab-orders/route.ts');
        const labOrderActionRoute = await import('../src/app/api/v1/lab-orders/[labOrderId]/[action]/route.ts');
        const labOrder = await readResponse(await invoke(labOrderRoute, actor.authUserId, organizationA, {
          serviceRequestId,
          patientId: patient.id,
          encounterId: encounter.body.data.id,
          testId: labTestId,
          specimenRequired: true,
        }));
        assert.equal(labOrder.status, 201);
        assert.equal(labOrder.body.success, true);
        assert.ok(labOrder.body.data.id);
        assert.equal(labOrder.body.data.serviceRequestId, serviceRequestId);
        assert.equal(labOrder.body.data.patientId, patient.id);
        assert.equal(labOrder.body.data.encounterId, encounter.body.data.id);
        assert.equal(labOrder.body.data.testId, labTestId);
        assert.equal(labOrder.body.data.status, 'draft');
        assert.equal(labOrder.body.data.specimenRequired, true);

        const persistedLabOrder = await client.query(
          `SELECT lo.id,lo.service_request_id,lo.patient_id,lo.encounter_id,lo.test_id,
                  lo.status,lo.specimen_required,lo.instructions,
                  sr.patient_id AS request_patient_id,sr.encounter_id AS request_encounter_id,
                  sf.organization_id AS request_organization_id,
                  e.patient_id AS encounter_patient_id,e.appointment_id AS encounter_appointment_id,
                  ef.organization_id AS encounter_organization_id,
                  p.organization_id AS patient_organization_id,
                  t.organization_id AS test_organization_id,t.name AS lab_test_name,
                  i.id AS item_id,i.test_id AS item_test_id,i.test_code_snapshot,i.test_name_snapshot,
                  i.specimen_type_snapshot,i.status AS item_status
           FROM hms.lab_orders lo
           JOIN hms.service_requests sr ON sr.id=lo.service_request_id
           JOIN hms.facilities sf ON sf.id=sr.facility_id
           JOIN hms.encounters e ON e.id=lo.encounter_id
           JOIN hms.facilities ef ON ef.id=e.facility_id
           JOIN hms.patients p ON p.id=lo.patient_id
           JOIN hms.lab_test_catalog t ON t.id=lo.test_id
           JOIN hms.lab_order_items i ON i.lab_order_id=lo.id
           WHERE lo.id=$1`,
          [labOrder.body.data.id],
        );
        assert.equal(persistedLabOrder.rowCount, 1, 'one selected Laboratory test creates one order item');
        assert.match(persistedLabOrder.rows[0].item_id, /^[0-9a-f-]{36}$/i);
        assert.deepEqual(persistedLabOrder.rows, [{
          id: labOrder.body.data.id,
          service_request_id: serviceRequestId,
          patient_id: patient.id,
          encounter_id: encounter.body.data.id,
          test_id: labTestId,
          status: 'draft',
          specimen_required: true,
          instructions: null,
          request_patient_id: patient.id,
          request_encounter_id: encounter.body.data.id,
          request_organization_id: organizationA,
          encounter_patient_id: patient.id,
          encounter_appointment_id: booking.body.data.id,
          encounter_organization_id: organizationA,
          patient_organization_id: organizationA,
          test_organization_id: organizationA,
          lab_test_name: 'Synthetic continuity test',
          item_id: persistedLabOrder.rows[0].item_id,
          item_test_id: labTestId,
          test_code_snapshot: `REG-APPT-LAB-${labTestId.slice(0, 8)}`,
          test_name_snapshot: 'Synthetic continuity test',
          specimen_type_snapshot: 'Whole blood',
          item_status: 'draft',
        }], 'the Lab order and item persist against the API-created patient and encounter');
        const labOrderAudit = await client.query(
          `SELECT user_id,organization_id,patient_id,encounter_id,action,entity_type,entity_id,old_values,new_values
           FROM hms.audit_logs WHERE organization_id=$1 AND entity_id=$2 AND action='lab_order.created'`,
          [organizationA, labOrder.body.data.id],
        );
        assert.deepEqual(labOrderAudit.rows, [{
          user_id: actor.appUserId,
          organization_id: organizationA,
          patient_id: patient.id,
          encounter_id: encounter.body.data.id,
          action: 'lab_order.created',
          entity_type: 'lab_order',
          entity_id: labOrder.body.data.id,
          old_values: null,
          new_values: { serviceRequestId, testIds: [labTestId], status: 'draft' },
        }], 'Lab order audit attribution uses the authenticated application user and API-created encounter');

        const labOrderItemId = persistedLabOrder.rows[0].item_id;
        const labOrderId = labOrder.body.data.id;
        const submittedOrder = await readResponse(await invoke(labOrderActionRoute, actor.authUserId, organizationA, {}, {
          params: { labOrderId, action: 'submit' },
          pathname: `/api/v1/lab-orders/${labOrderId}/submit`,
        }));
        assert.equal(submittedOrder.status, 200);
        assert.equal(submittedOrder.body.data.status, 'submitted');
        const startedOrder = await readResponse(await invoke(labOrderActionRoute, actor.authUserId, organizationA, {}, {
          params: { labOrderId, action: 'start' },
          pathname: `/api/v1/lab-orders/${labOrderId}/start`,
        }));
        assert.equal(startedOrder.status, 200);
        assert.equal(startedOrder.body.data.status, 'in_progress');

        const accessionNumber = `REG-APPT-ACC-${id().slice(0, 8)}`;
        const createdSpecimen = await readResponse(await invoke(specimenRoute, actor.authUserId, organizationA, {
          patientId: patient.id,
          encounterId: encounter.body.data.id,
          labOrderId,
          accessionNumber,
          specimenType: 'Whole blood',
        }));
        assert.equal(createdSpecimen.status, 201);
        assert.equal(createdSpecimen.body.success, true);
        assert.equal(createdSpecimen.body.data.status, 'pending');
        const specimenId = createdSpecimen.body.data.id;
        assert.ok(specimenId);
        assert.equal(createdSpecimen.body.data.patientId, patient.id);
        assert.equal(createdSpecimen.body.data.encounterId, encounter.body.data.id);
        assert.equal(createdSpecimen.body.data.labOrderId, labOrderId);

        async function specimenTransition(action, expectedStatus) {
          const response = await readResponse(await invoke(specimenActionRoute, actor.authUserId, organizationA, {}, {
            params: { specimenId, action },
            pathname: `/api/v1/specimens/${specimenId}/${action}`,
          }));
          assert.equal(response.status, 200, `specimen ${action} succeeds`);
          assert.equal(response.body.data.status, expectedStatus);
          return response;
        }
        await specimenTransition('collect', 'collected');
        await specimenTransition('receive', 'received');
        await specimenTransition('process', 'processing');
        await specimenTransition('complete', 'processed');

        const createdResult = await readResponse(await invoke(labResultRoute, actor.authUserId, organizationA, {
          labOrderId,
          labOrderItemId,
          specimenId,
          patientId: patient.id,
          encounterId: encounter.body.data.id,
          resultText: 'Synthetic non-clinical result',
        }));
        assert.equal(createdResult.status, 201);
        assert.equal(createdResult.body.success, true);
        assert.equal(createdResult.body.data.resultStatus, 'draft');
        assert.equal(createdResult.body.data.criticalResult, false);
        const labResultId = createdResult.body.data.id;
        assert.ok(labResultId);
        const preliminaryResult = await readResponse(await invoke(labResultActionRoute, actor.authUserId, organizationA, {}, {
          params: { labResultId, action: 'preliminary' },
          pathname: `/api/v1/lab-results/${labResultId}/preliminary`,
        }));
        assert.equal(preliminaryResult.status, 200);
        assert.equal(preliminaryResult.body.data.result_status, 'preliminary');
        const finalResult = await readResponse(await invoke(labResultActionRoute, actor.authUserId, organizationA, {}, {
          params: { labResultId, action: 'verify' },
          pathname: `/api/v1/lab-results/${labResultId}/verify`,
        }));
        assert.equal(finalResult.status, 200);
        assert.equal(finalResult.body.data.result_status, 'final');

        const persistedFinalWorkflow = await client.query(
          `SELECT p.id AS patient_id,p.organization_id AS patient_organization_id,
                  a.id AS appointment_id,a.status AS appointment_status,a.patient_id AS appointment_patient_id,
                  e.id AS encounter_id,e.patient_id AS encounter_patient_id,e.appointment_id AS encounter_appointment_id,
                  ef.organization_id AS encounter_organization_id,
                  sr.id AS service_request_id,sr.patient_id AS request_patient_id,sr.encounter_id AS request_encounter_id,
                  sf.organization_id AS request_organization_id,
                  lo.id AS lab_order_id,lo.status AS lab_order_status,lo.service_request_id AS order_service_request_id,
                  lo.patient_id AS order_patient_id,lo.encounter_id AS order_encounter_id,lo.test_id AS order_test_id,
                  i.id AS lab_order_item_id,i.status AS item_status,i.test_id AS item_test_id,
                  s.id AS specimen_id,s.accession_number,s.status AS specimen_status,s.lab_order_id AS specimen_order_id,
                  s.patient_id AS specimen_patient_id,s.encounter_id AS specimen_encounter_id,s.specimen_type,
                  s.collected_by_staff_id,s.received_by_staff_id,s.processing_by_staff_id,s.processed_by_staff_id,
                  s.collected_at,s.received_at,s.processing_at,s.processed_at,
                  t.organization_id AS test_organization_id,
                  r.id AS lab_result_id,r.result_status,r.result_text,r.lab_order_id AS result_order_id,
                  r.lab_order_item_id AS result_item_id,r.specimen_id AS result_specimen_id,
                  r.patient_id AS result_patient_id,r.encounter_id AS result_encounter_id,
                  r.verified_by_staff_id,r.verified_at
           FROM hms.lab_results r
           JOIN hms.lab_orders lo ON lo.id=r.lab_order_id
           JOIN hms.lab_order_items i ON i.id=r.lab_order_item_id AND i.lab_order_id=lo.id
           JOIN hms.specimens s ON s.id=r.specimen_id AND s.lab_order_id=lo.id
           JOIN hms.lab_test_catalog t ON t.id=i.test_id
           JOIN hms.service_requests sr ON sr.id=lo.service_request_id
           JOIN hms.facilities sf ON sf.id=sr.facility_id
           JOIN hms.patients p ON p.id=lo.patient_id
           JOIN hms.encounters e ON e.id=lo.encounter_id
           JOIN hms.facilities ef ON ef.id=e.facility_id
           JOIN hms.appointments a ON a.id=e.appointment_id
           WHERE r.id=$1`,
          [labResultId],
        );
        assert.equal(persistedFinalWorkflow.rowCount, 1);
        const finalRow = persistedFinalWorkflow.rows[0];
        assert.equal(finalRow.patient_id, patient.id);
        assert.equal(finalRow.patient_organization_id, organizationA);
        assert.equal(finalRow.appointment_id, booking.body.data.id);
        assert.equal(finalRow.appointment_status, 'booked');
        assert.equal(finalRow.appointment_patient_id, patient.id);
        assert.equal(finalRow.encounter_id, encounter.body.data.id);
        assert.equal(finalRow.encounter_patient_id, patient.id);
        assert.equal(finalRow.encounter_appointment_id, booking.body.data.id);
        assert.equal(finalRow.encounter_organization_id, organizationA);
        assert.equal(finalRow.service_request_id, serviceRequestId);
        assert.equal(finalRow.request_patient_id, patient.id);
        assert.equal(finalRow.request_encounter_id, encounter.body.data.id);
        assert.equal(finalRow.request_organization_id, organizationA);
        assert.equal(finalRow.lab_order_id, labOrderId);
        assert.equal(finalRow.lab_order_status, 'in_progress');
        assert.equal(finalRow.order_service_request_id, serviceRequestId);
        assert.equal(finalRow.order_patient_id, patient.id);
        assert.equal(finalRow.order_encounter_id, encounter.body.data.id);
        assert.equal(finalRow.order_test_id, labTestId);
        assert.equal(finalRow.lab_order_item_id, labOrderItemId);
        assert.equal(finalRow.item_test_id, labTestId);
        assert.equal(finalRow.item_status, 'in_progress');
        assert.equal(finalRow.specimen_id, specimenId);
        assert.equal(finalRow.accession_number, accessionNumber);
        assert.equal(finalRow.specimen_status, 'processed');
        assert.equal(finalRow.specimen_order_id, labOrderId);
        assert.equal(finalRow.specimen_patient_id, patient.id);
        assert.equal(finalRow.specimen_encounter_id, encounter.body.data.id);
        assert.equal(finalRow.specimen_type, 'Whole blood');
        assert.equal(finalRow.test_organization_id, organizationA);
        assert.equal(finalRow.lab_result_id, labResultId);
        assert.equal(finalRow.result_status, 'final');
        assert.equal(finalRow.result_text, 'Synthetic non-clinical result');
        assert.equal(finalRow.result_order_id, labOrderId);
        assert.equal(finalRow.result_item_id, labOrderItemId);
        assert.equal(finalRow.result_specimen_id, specimenId);
        assert.equal(finalRow.result_patient_id, patient.id);
        assert.equal(finalRow.result_encounter_id, encounter.body.data.id);
        assert.equal(finalRow.collected_by_staff_id, actor.staffId);
        assert.equal(finalRow.received_by_staff_id, actor.staffId);
        assert.equal(finalRow.processing_by_staff_id, actor.staffId);
        assert.equal(finalRow.processed_by_staff_id, actor.staffId);
        assert.ok(finalRow.collected_at && finalRow.received_at && finalRow.processing_at && finalRow.processed_at);
        assert.equal(finalRow.verified_by_staff_id, actor.staffId);
        assert.ok(finalRow.verified_at);

        const laboratoryAudit = await client.query(
          `SELECT action,entity_type,entity_id,user_id,organization_id,patient_id,encounter_id
           FROM hms.audit_logs
           WHERE organization_id=$1 AND entity_id=ANY($2::uuid[])`,
          [organizationA, [labOrderId, specimenId, labResultId]],
        );
        const actualLaboratoryAudit = laboratoryAudit.rows.map((row) => ({
          action: row.action,
          entityType: row.entity_type,
          entityId: row.entity_id,
          userId: row.user_id,
          organizationId: row.organization_id,
          patientId: row.patient_id,
          encounterId: row.encounter_id,
        })).sort((left, right) => left.action.localeCompare(right.action));
        const expectedLaboratoryAudit = [
          ['lab_order.created', 'lab_order', labOrderId],
          ['lab_order.submitted', 'lab_order', labOrderId],
          ['lab_order.in_progress', 'lab_order', labOrderId],
          ['specimen.collected', 'specimen', specimenId],
          ['specimen.received', 'specimen', specimenId],
          ['specimen.processing', 'specimen', specimenId],
          ['specimen.processed', 'specimen', specimenId],
          ['lab_result.created', 'lab_result', labResultId],
          ['lab_result.preliminary', 'lab_result', labResultId],
          ['lab_result.final', 'lab_result', labResultId],
        ].map(([action, entityType, entityId]) => ({
          action,
          entityType,
          entityId,
          userId: actor.appUserId,
          organizationId: organizationA,
          patientId: patient.id,
          encounterId: encounter.body.data.id,
        })).sort((left, right) => left.action.localeCompare(right.action));
        assert.deepEqual(actualLaboratoryAudit, expectedLaboratoryAudit,
          'Laboratory workflow audit events retain the authenticated actor and API-created patient/encounter scope');

        const foreignPatientId = id();
        await client.query(
          `INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata)
           VALUES($1,$2,$3,'Synthetic Foreign Patient','Tenant Boundary','active','{}'::jsonb)`,
          [foreignPatientId, organizationB, `SYN-FOREIGN-${foreignPatientId.slice(0, 8)}`],
        );
        const foreignPatientMrn = `SYN-FOREIGN-${foreignPatientId.slice(0, 8)}`;
        const beforeForeignPatientBooking = await appointmentSnapshot();
        const foreignPatientBooking = await readResponse(await invoke(
          appointmentRoute, actor.authUserId, organizationA, appointmentBody(foreignPatientId, slots[2]),
        ));
        assert.equal(foreignPatientBooking.status, 404,
          'the A-scoped API reaches the service, which rejects a patient owned by Organization B');
        assert.equal(foreignPatientBooking.body.error.code, 'NotFoundError');
        assert.deepEqual(await appointmentSnapshot(), beforeForeignPatientBooking,
          'cross-organization patient rejection leaves appointment records, reference sequence, and audit unchanged');

        const originalWorkerEnv = new Map([
          'NODE_ENV', 'NEXT_TELEMETRY_DISABLED', 'NEXT_PUBLIC_SUPABASE_URL',
          'SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
        ].map((key) => [key, process.env[key]]));
        let worker;
        let browserResult;
        let workerShutdown;
        let workerStartupFailed = false;
        let workerShutdownFailed = false;
        try {
          process.env.NODE_ENV = 'development';
          process.env.NEXT_TELEMETRY_DISABLED = '1';
          process.env.NEXT_PUBLIC_SUPABASE_URL = localJwksBase;
          process.env.SUPABASE_ANON_KEY = 'local-test-only-unused';
          process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'local-test-only-unused';
          process.env.SUPABASE_SERVICE_ROLE_KEY = 'local-test-only-unused';
          worker = createEmergencyNextProcess({
            cwd: process.cwd(),
            env: process.env,
            capturePatientProfileRequestErrors: true,
          });
          const next = await worker.start();
          browserResult = await verifyPatientVisitContinuityInBrowser({
            base: next.base,
            token: await signedToken(profileReader.authUserId),
            expected: {
              patientId: patient.id,
              mrn: patient.medical_record_number,
              appointmentId: booking.body.data.id,
              appointmentReference: booking.body.data.appointmentReference,
              encounterId: encounter.body.data.id,
              encounterNumber: encounter.body.data.encounterNumber,
              labResultId,
              labTestName: finalRow.lab_test_name,
              foreignPatientId,
              foreignMrn: foreignPatientMrn,
              username: profileReaderUsername,
              organizationId: organizationA,
            },
          });
        } catch {
          workerStartupFailed = true;
        } finally {
          if (worker) {
            try { workerShutdown = await worker.stop(); }
            catch (error) {
              workerShutdownFailed = true;
              workerShutdown = error?.shutdownDiagnostics || null;
            }
          }
          for (const [key, value] of originalWorkerEnv) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
          }
        }
        const browserChecks = browserResult?.checks || {};
        const browserPassed = !workerStartupFailed && !workerShutdownFailed
          && browserResult?.failure == null
          && Object.keys(browserChecks).length > 0
          && Object.values(browserChecks).every((passed) => passed === true)
          && browserResult?.browserProcess?.exitConfirmed === true
          && browserResult?.profileCleanup?.completed === true
          && browserResult?.profileCleanup?.removed === true;
        const shutdownReceipt = workerShutdown && {
          gracefulShutdownRequestedAt: workerShutdown.gracefulShutdownRequestedAt ?? null,
          shutdownAcknowledged: workerShutdown.shutdownAcknowledged === true,
          shutdownAcknowledgedAt: workerShutdown.shutdownAcknowledgedAt ?? null,
          shutdownTimeoutExpired: workerShutdown.shutdownTimeoutExpired === true,
          terminationFallbackInvoked: workerShutdown.terminationFallbackInvoked === true,
          childExitConfirmed: workerShutdown.childExitConfirmed === true,
          childExitCode: workerShutdown.childExitCode ?? null,
          childExitSignal: workerShutdown.childExitSignal ?? null,
          stdioCloseObserved: workerShutdown.stdioCloseObserved === true,
          stdioClosedAt: workerShutdown.stdioClosedAt ?? null,
          stdioCloseWaitStatus: workerShutdown.stdioCloseWaitStatus ?? 'not-awaited',
          pendingCleanupStep: workerShutdown.pendingCleanupStep ?? null,
          activeResourceSnapshots: workerShutdown.activeResourceSnapshots ?? [],
        };
        console.log(`PATIENT_VISIT_CONTINUITY_BROWSER_RESULT=${JSON.stringify({
          browserChecks,
          profileReadiness: browserResult?.profileReadiness ?? null,
          failure: browserResult?.failure ?? null,
          failureStage: browserResult?.failure?.stage ?? (workerStartupFailed ? 'next-worker-startup' : null),
          navigationDiagnostic: browserResult?.navigationDiagnostic ?? null,
          navigationTrace: browserResult?.navigationTrace ?? null,
          unmatchedCdpResponses: browserResult?.unmatchedCdpResponses ?? null,
          workerHttpDiagnostics: workerShutdown?.patientProfileHttpDiagnostics ?? null,
          responseCloseTiming: summarizePatientVisitResponseCloseTiming(
            workerShutdown?.patientProfileHttpDiagnostics,
            browserResult?.browserLifecycle,
          ),
          workerRequestErrorDiagnostics: workerShutdown?.patientProfileRequestErrors ?? null,
          nextServerOutputDiagnostics: workerShutdown?.nextServerOutputDiagnostics ?? null,
          browserProcess: browserResult?.browserProcess ?? null,
          browserLifecycle: browserResult?.browserLifecycle ?? null,
          profileCleanup: browserResult?.profileCleanup ?? null,
          nextShutdown: shutdownReceipt,
          nextShutdownFailed: workerShutdownFailed,
        })}`);
        assert.equal(browserPassed, true, 'authenticated patient profile navigation, permissions, organization isolation, and cleanup checks pass');
        assert.equal(workerShutdown?.shutdownAcknowledged, true, 'isolated Next worker acknowledged shutdown');
        assert.equal(workerShutdown?.childExitConfirmed, true, 'isolated Next worker exit was confirmed');
        assert.equal(workerShutdown?.childExitCode, 0, 'isolated Next worker exited successfully');
        assert.equal(workerShutdown?.shutdownTimeoutExpired, false, 'isolated Next worker shutdown did not time out');
        assert.equal(workerShutdown?.terminationFallbackInvoked, false, 'isolated Next worker required no termination fallback');

        return {
          patientId: patient.id,
          patientMrn: patient.medical_record_number,
          mrnNextValue: mrnSequence.rows[0].next_value,
          appointmentId: booking.body.data.id,
          appointmentReference: booking.body.data.appointmentReference,
          encounterId: encounter.body.data.id,
          encounterNumber: encounter.body.data.encounterNumber,
          labOrderId: labOrder.body.data.id,
          specimenId,
          labResultId,
          labOrderStatus: finalRow.lab_order_status,
          specimenStatus: finalRow.specimen_status,
          resultStatus: finalRow.result_status,
          labOrderAuditUserId: labOrderAudit.rows[0].user_id,
          labWorkflowAuditCount: laboratoryAudit.rowCount,
          registrationAuditUserId: registrationAudit.rows[0].user_id,
          appointmentAuditUserId: appointmentAudit.rows[0].user_id,
          encounterAuditUserId: encounterAudit.rows[0].user_id,
          deniedRegistrationStatus: deniedRegistration.status,
          deniedBookingStatus: deniedBooking.status,
          foreignPatientBookingStatus: foreignPatientBooking.status,
          patientVisitBrowserChecks: browserChecks,
          patientVisitBrowserProcessExitCode: browserResult?.browserProcess?.exitCode ?? null,
          patientVisitBrowserProfileRemoved: browserResult?.profileCleanup?.removed === true,
          patientVisitNextShutdownAcknowledged: workerShutdown?.shutdownAcknowledged === true,
          patientVisitNextShutdownExitCode: workerShutdown?.childExitCode ?? null,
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

    assert.equal(replay.cleaned, true, 'the uniquely named disposable database is removed after the run');
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.match(replay.result.patientMrn, /^SYN-[0-9a-f]{8}-00023$/);
    assert.equal(replay.result.mrnNextValue, '24');
    assert.equal(replay.result.appointmentReference, 'APT-000001');
    assert.equal(replay.result.encounterNumber, 'ENC-000001');
    assert.ok(replay.result.encounterId);
    assert.ok(replay.result.labOrderId);
    assert.ok(replay.result.specimenId);
    assert.ok(replay.result.labResultId);
    assert.equal(replay.result.labOrderStatus, 'in_progress');
    assert.equal(replay.result.specimenStatus, 'processed');
    assert.equal(replay.result.resultStatus, 'final');
    assert.equal(replay.result.labWorkflowAuditCount, 10);
    assert.equal(replay.result.registrationAuditUserId, replay.result.appointmentAuditUserId);
    assert.equal(replay.result.appointmentAuditUserId, replay.result.encounterAuditUserId);
    assert.equal(replay.result.encounterAuditUserId, replay.result.labOrderAuditUserId);
    assert.equal(replay.result.deniedRegistrationStatus, 403);
    assert.equal(replay.result.deniedBookingStatus, 403);
    assert.equal(replay.result.foreignPatientBookingStatus, 404);
    assert.ok(Object.values(replay.result.patientVisitBrowserChecks).length > 0);
    assert.ok(Object.values(replay.result.patientVisitBrowserChecks).every((passed) => passed === true));
    assert.equal(replay.result.patientVisitBrowserProcessExitCode, 0);
    assert.equal(replay.result.patientVisitBrowserProfileRemoved, true);
    assert.equal(replay.result.patientVisitNextShutdownAcknowledged, true);
    assert.equal(replay.result.patientVisitNextShutdownExitCode, 0);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
