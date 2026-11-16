import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { register } from 'node:module';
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
const signingKeyId = 'inpatient-lifecycle-local-integration-key';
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

async function invoke(route, method, pathname, authUserId, body, params, idempotencyKey) {
  const headers = {
    Authorization: `Bearer ${await signedToken(authUserId)}`,
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const response = await route[method](new Request(`http://127.0.0.1${pathname}`, {
    method,
    headers,
    body: JSON.stringify(body),
  }), params ? { params: Promise.resolve(params) } : undefined);
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, organizationId, identity, grants) {
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [identity.appUserId, identity.authUserId, `ili-${identity.appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Inpatient Lifecycle Actor','active')`,
    [identity.staffId, organizationId, identity.appUserId, `ILI-${identity.staffId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [identity.roleId, organizationId, `ili-${identity.roleId.slice(0, 8)}`, 'Synthetic inpatient lifecycle role'],
  );
  const grantsResult = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
    [identity.roleId, grants],
  );
  assert.equal(grantsResult.rowCount, grants.length, 'clean-install replay must provide the exact route permissions');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
     VALUES($1,$2,true,NULL,NULL)`,
    [identity.appUserId, identity.roleId],
  );
}

async function createLocation(client, services, organizationId, facilityId, prefix) {
  const location = await services.createLocationService(organizationId, {
    facilityId,
    code: `${prefix}-L-${id().slice(0, 8)}`,
    name: `Synthetic ${prefix} location`,
    locationType: 'ward',
    active: true,
  });
  const ward = await services.createWardService(organizationId, {
    facilityId,
    locationId: location.id,
    code: `${prefix}-W-${id().slice(0, 8)}`,
    name: `Synthetic ${prefix} ward`,
    active: true,
  });
  const room = await services.createRoomService(organizationId, {
    wardId: ward.id,
    roomNumber: `${prefix}-R-${id().slice(0, 8)}`,
    active: true,
  });
  const bed = await services.createBedService(organizationId, {
    wardId: ward.id,
    roomId: room.id,
    bedNumber: `${prefix}-B-${id().slice(0, 8)}`,
    active: true,
    operationalStatus: 'available',
  });
  return { location, ward, room, bed };
}

test('authenticated inpatient lifecycle preserves transfer-completion atomicity and recovery', {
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
      if (previousPool !== undefined) delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const admissionRoute = await import('../src/app/api/v1/admissions/route.ts');
        const bedAssignmentRoute = await import('../src/app/api/v1/admissions/[admissionId]/bed-assignments/route.ts');
        const transferCreateRoute = await import('../src/app/api/v1/encounters/[encounterId]/transfers/route.ts');
        const transferRoute = await import('../src/app/api/v1/patient-transfers/[transferId]/route.ts');
        const dischargeRoute = await import('../src/app/api/v1/admissions/[admissionId]/discharge/route.ts');
        const services = {
          createWardService: (await import('../src/modules/wards/ward.service.ts')).createWardService,
          createRoomService: (await import('../src/modules/rooms/room.service.ts')).createRoomService,
          createBedService: (await import('../src/modules/beds/bed.service.ts')).createBedService,
          createLocationService: (await import('../src/modules/locations/location.service.ts')).createLocationService,
        };

        const organizationId = id();
        const facilityId = id();
        const destinationFacilityId = id();
        const patientId = id();
        const encounterId = id();
        const actor = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const requiredPermissions = [
          'admissions.create',
          'bed_assignments.create',
          'patient_transfers.create',
          'patient_transfers.accept',
          'patient_transfers.update',
          'patient_transfers.complete',
          'discharges.create',
        ];

        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2)', [
          organizationId,
          `Synthetic inpatient lifecycle ${organizationId}`,
        ]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES
            ($1,$2,$3,'Synthetic inpatient source',true),
            ($4,$2,$5,'Synthetic inpatient destination',true)
        `, [facilityId, organizationId, `ILI-${facilityId.slice(0, 8)}`, destinationFacilityId, `ILI-${destinationFacilityId.slice(0, 8)}`]);
        await createIdentity(client, organizationId, actor, requiredPermissions);
        await client.query(`
          INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name)
          VALUES($1,$2,$3,'Synthetic','Inpatient Lifecycle Patient')
        `, [patientId, organizationId, `ILI-MRN-${patientId}`]);
        await client.query(`
          INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status)
          VALUES($1,$2,$3,$4,'inpatient','in_progress')
        `, [encounterId, facilityId, patientId, `ILI-ENC-${encounterId}`]);

        const source = await createLocation(client, services, organizationId, facilityId, 'ILI-SOURCE');
        const destination = await createLocation(client, services, organizationId, destinationFacilityId, 'ILI-DEST');
        const idempotencyKey = id();
        const admittedAt = new Date().toISOString();
        const admissionResponse = await invoke(
          admissionRoute,
          'POST',
          '/api/v1/admissions',
          actor.authUserId,
          { encounterId, patientId, admissionType: 'inpatient', admittedAt },
          undefined,
          idempotencyKey,
        );
        assert.equal(admissionResponse.status, 201);
        assert.equal(admissionResponse.body.success, true);
        const admission = admissionResponse.body.data;
        assert.equal(admission.patientId, patientId);
        assert.equal(admission.encounterId, encounterId);
        assert.equal(admission.status, 'admitted');
        assert.equal(admission.admittedByStaffId, actor.staffId);

        const assignmentResponse = await invoke(
          bedAssignmentRoute,
          'POST',
          `/api/v1/admissions/${admission.id}/bed-assignments`,
          actor.authUserId,
          { bedId: source.bed.id, reasonForChange: 'Initial synthetic placement' },
          { admissionId: admission.id },
        );
        assert.equal(assignmentResponse.status, 201);
        assert.equal(assignmentResponse.body.success, true);
        const initialAssignment = assignmentResponse.body.data;
        assert.equal(initialAssignment.admissionId, admission.id);
        assert.equal(initialAssignment.patientId, patientId);
        assert.equal(initialAssignment.bedId, source.bed.id);
        assert.equal(initialAssignment.assignedByStaffId, actor.staffId);
        assert.equal(initialAssignment.status, 'active');

        const transferBody = {
          facilityId,
          patientId,
          encounterId,
          admissionId: admission.id,
          transferNumber: `ILI-PT-${id().slice(0, 8)}`,
          transferType: 'interfacility',
          fromFacilityId: facilityId,
          toFacilityId: destinationFacilityId,
          fromBedId: source.bed.id,
          toBedId: destination.bed.id,
          reason: 'Synthetic authenticated inpatient transfer',
        };
        const transferResponse = await invoke(
          transferCreateRoute,
          'POST',
          `/api/v1/encounters/${encounterId}/transfers`,
          actor.authUserId,
          transferBody,
          { encounterId },
        );
        assert.equal(transferResponse.status, 201);
        assert.equal(transferResponse.body.success, true);
        const transfer = transferResponse.body.data;
        assert.equal(transfer.patientId, patientId);
        assert.equal(transfer.encounterId, encounterId);
        assert.equal(transfer.admissionId, admission.id);
        assert.equal(transfer.status, 'requested');
        assert.equal(transfer.fromBedId, source.bed.id);
        assert.equal(transfer.toBedId, destination.bed.id);

        for (const status of ['accepted', 'departed', 'arrived']) {
          const response = await invoke(
            transferRoute,
            'PATCH',
            `/api/v1/patient-transfers/${transfer.id}`,
            actor.authUserId,
            { status },
            { transferId: transfer.id },
          );
          assert.equal(response.status, 200, `transfer transition to ${status} succeeds`);
          assert.equal(response.body.success, true);
          assert.equal(response.body.data.status, status);
        }

        const competingPatientId = id();
        const competingEncounterId = id();
        await client.query(`
          INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name)
          VALUES($1,$2,$3,'Synthetic','Competing Occupant')
        `, [competingPatientId, organizationId, `ILI-MRN-${competingPatientId}`]);
        await client.query(`
          INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status)
          VALUES($1,$2,$3,$4,'inpatient','in_progress')
        `, [competingEncounterId, destinationFacilityId, competingPatientId, `ILI-ENC-${competingEncounterId}`]);
        const competingAdmissionResponse = await invoke(
          admissionRoute,
          'POST',
          '/api/v1/admissions',
          actor.authUserId,
          { encounterId: competingEncounterId, patientId: competingPatientId, admissionType: 'inpatient', admittedAt: new Date().toISOString() },
          undefined,
          id(),
        );
        assert.equal(competingAdmissionResponse.status, 201);
        const competingAdmission = competingAdmissionResponse.body.data;
        const competingAssignmentResponse = await invoke(
          bedAssignmentRoute,
          'POST',
          `/api/v1/admissions/${competingAdmission.id}/bed-assignments`,
          actor.authUserId,
          { bedId: destination.bed.id, reasonForChange: 'Synthetic competing occupancy before transfer completion' },
          { admissionId: competingAdmission.id },
        );
        assert.equal(competingAssignmentResponse.status, 201);
        const competingAssignment = competingAssignmentResponse.body.data;

        const completionAtomicitySnapshot = async () => {
          const currentTransfer = await client.query(`
            SELECT id,status,completed_at,updated_at FROM hms.patient_transfers WHERE id=$1
          `, [transfer.id]);
          const relevantAssignments = await client.query(`
            SELECT id,admission_id,patient_id,bed_id,assigned_by_staff_id,status,starts_at,ends_at
            FROM hms.bed_assignments WHERE bed_id=ANY($1::uuid[]) ORDER BY bed_id,id
          `, [[source.bed.id, destination.bed.id]]);
          const currentLocations = await client.query(`
            SELECT encounter_id,location_id,starts_at,ends_at
            FROM hms.encounter_locations WHERE encounter_id=$1 ORDER BY starts_at,id
          `, [encounterId]);
          const relatedAudit = await client.query(`
            SELECT action,entity_type,entity_id,user_id,organization_id,patient_id,encounter_id,old_values,new_values
            FROM hms.audit_logs
            WHERE organization_id=$1 AND (
              encounter_id=$2 OR entity_id=ANY($3::uuid[])
            ) ORDER BY occurred_at,id
          `, [organizationId, encounterId, [transfer.id, initialAssignment.id, competingAssignment.id]]);
          assert.equal(currentTransfer.rowCount, 1);
          return {
            transfer: currentTransfer.rows,
            assignments: relevantAssignments.rows,
            encounterLocations: currentLocations.rows,
            audit: relatedAudit.rows,
          };
        };

        const beforeRejectedCompletion = await completionAtomicitySnapshot();
        assert.equal(beforeRejectedCompletion.transfer[0].status, 'arrived');
        assert.ok(beforeRejectedCompletion.assignments.some((row) => row.id === initialAssignment.id && row.status === 'active'));
        assert.ok(beforeRejectedCompletion.assignments.some((row) => row.id === competingAssignment.id && row.status === 'active'));
        const rejectedCompletion = await invoke(
          transferRoute,
          'PATCH',
          `/api/v1/patient-transfers/${transfer.id}`,
          actor.authUserId,
          { status: 'completed' },
          { transferId: transfer.id },
        );
        assert.equal(rejectedCompletion.status, 409, 'occupied destination conflicts with completion');
        assert.equal(rejectedCompletion.body.success, false);
        assert.equal(rejectedCompletion.body.error.code, 'ConflictError');
        assert.deepEqual(await completionAtomicitySnapshot(), beforeRejectedCompletion,
          'rejected completion rolls back transfer, assignments, encounter location, and audit changes');

        const releaseCompetitor = await invoke(
          dischargeRoute,
          'POST',
          `/api/v1/admissions/${competingAdmission.id}/discharge`,
          actor.authUserId,
          { dischargedAt: new Date().toISOString(), disposition: 'home', dischargeInstructions: 'Synthetic competing admission discharge' },
          { admissionId: competingAdmission.id },
        );
        assert.equal(releaseCompetitor.status, 201, 'supported discharge workflow releases competing occupancy');
        const releasedCompetingAssignment = await client.query(`
          SELECT status,ends_at FROM hms.bed_assignments WHERE id=$1
        `, [competingAssignment.id]);
        assert.equal(releasedCompetingAssignment.rows[0]?.status, 'completed');
        assert.ok(releasedCompetingAssignment.rows[0]?.ends_at);

        const retriedCompletion = await invoke(
          transferRoute,
          'PATCH',
          `/api/v1/patient-transfers/${transfer.id}`,
          actor.authUserId,
          { status: 'completed' },
          { transferId: transfer.id },
        );
        assert.equal(retriedCompletion.status, 200, 'completion succeeds after the competing admission is discharged');
        assert.equal(retriedCompletion.body.data.status, 'completed');
        const activeEncounterLocation = await client.query(`
          SELECT location_id FROM hms.encounter_locations WHERE encounter_id=$1 AND ends_at IS NULL
        `, [encounterId]);
        const destinationLocation = await client.query(`
          SELECT COALESCE(b.location_id,w.location_id) AS location_id
          FROM hms.beds b JOIN hms.wards w ON w.id=b.ward_id WHERE b.id=$1
        `, [destination.bed.id]);
        assert.deepEqual(activeEncounterLocation.rows, [{ location_id: destinationLocation.rows[0].location_id }]);

        const transferState = await client.query(`
          SELECT pt.id, pt.status, pt.patient_id, pt.encounter_id, pt.admission_id,
                 pt.from_bed_id, pt.to_bed_id, pt.requested_by_staff_id, pt.accepted_by_staff_id,
                 pt.accepted_at, pt.departed_at, pt.arrived_at, pt.completed_at,
                 f.organization_id
          FROM hms.patient_transfers pt
          JOIN hms.facilities f ON f.id=pt.facility_id
          WHERE pt.id=$1
        `, [transfer.id]);
        assert.equal(transferState.rowCount, 1);
        const persistedTransfer = transferState.rows[0];
        assert.deepEqual({
          id: persistedTransfer.id,
          status: persistedTransfer.status,
          patient_id: persistedTransfer.patient_id,
          encounter_id: persistedTransfer.encounter_id,
          admission_id: persistedTransfer.admission_id,
          from_bed_id: persistedTransfer.from_bed_id,
          to_bed_id: persistedTransfer.to_bed_id,
          requested_by_staff_id: persistedTransfer.requested_by_staff_id,
          accepted_by_staff_id: persistedTransfer.accepted_by_staff_id,
          organization_id: persistedTransfer.organization_id,
        }, {
          id: transfer.id,
          status: 'completed',
          patient_id: patientId,
          encounter_id: encounterId,
          admission_id: admission.id,
          from_bed_id: source.bed.id,
          to_bed_id: destination.bed.id,
          requested_by_staff_id: actor.staffId,
          accepted_by_staff_id: actor.staffId,
          organization_id: organizationId,
        });
        assert.ok(persistedTransfer.accepted_at);
        assert.ok(persistedTransfer.departed_at);
        assert.ok(persistedTransfer.arrived_at);
        assert.ok(persistedTransfer.completed_at);

        const assignmentsAfterTransfer = await client.query(`
          SELECT ba.id, ba.admission_id, ba.patient_id, ba.bed_id, ba.assigned_by_staff_id,
                 ba.status, ba.ends_at, f.organization_id
          FROM hms.bed_assignments ba
          JOIN hms.beds b ON b.id=ba.bed_id
          JOIN hms.wards w ON w.id=b.ward_id
          JOIN hms.facilities f ON f.id=w.facility_id
          WHERE ba.admission_id=$1
          ORDER BY ba.bed_id
        `, [admission.id]);
        assert.equal(assignmentsAfterTransfer.rowCount, 2);
        const sourceAssignment = assignmentsAfterTransfer.rows.find((row) => row.bed_id === source.bed.id);
        const destinationAssignment = assignmentsAfterTransfer.rows.find((row) => row.bed_id === destination.bed.id);
        assert.ok(sourceAssignment);
        assert.equal(sourceAssignment.status, 'completed');
        assert.ok(sourceAssignment.ends_at);
        assert.ok(destinationAssignment);
        assert.equal(destinationAssignment.status, 'active');
        assert.equal(destinationAssignment.ends_at, null);
        for (const assignment of assignmentsAfterTransfer.rows) {
          assert.equal(assignment.admission_id, admission.id);
          assert.equal(assignment.patient_id, patientId);
          assert.equal(assignment.organization_id, organizationId);
        }
        assert.equal(destinationAssignment.assigned_by_staff_id, actor.staffId);

        const dischargedAt = new Date().toISOString();
        const dischargeResponse = await invoke(
          dischargeRoute,
          'POST',
          `/api/v1/admissions/${admission.id}/discharge`,
          actor.authUserId,
          { dischargedAt, disposition: 'home', dischargeInstructions: 'Synthetic lifecycle instructions' },
          { admissionId: admission.id },
        );
        assert.equal(dischargeResponse.status, 201);
        assert.equal(dischargeResponse.body.success, true);
        const discharge = dischargeResponse.body.data;
        assert.equal(discharge.admissionId, admission.id);
        assert.equal(discharge.patientId, patientId);
        assert.equal(discharge.encounterId, encounterId);
        assert.equal(discharge.dischargedByStaffId, actor.staffId);
        assert.equal(discharge.disposition, 'home');

        const finalAdmission = await client.query(`
            SELECT a.id,a.patient_id,a.encounter_id,a.status,a.admission_number,
                   a.admitted_by_staff_id,f.organization_id
            FROM hms.admissions a
            JOIN hms.encounters e ON e.id=a.encounter_id
            JOIN hms.facilities f ON f.id=e.facility_id
            WHERE a.id=$1
          `, [admission.id]);
        const finalEncounter = await client.query('SELECT id,patient_id,facility_id,status,discharge_disposition FROM hms.encounters WHERE id=$1', [encounterId]);
        const finalDischarge = await client.query(`
            SELECT d.id,d.admission_id,d.patient_id,d.encounter_id,d.discharged_by_staff_id,
                   d.discharged_at,d.disposition,f.organization_id
            FROM hms.discharges d
            JOIN hms.admissions a ON a.id=d.admission_id
              AND a.patient_id=d.patient_id AND a.encounter_id=d.encounter_id
            JOIN hms.encounters e ON e.id=a.encounter_id AND e.patient_id=a.patient_id
            JOIN hms.facilities f ON f.id=e.facility_id
            WHERE d.id=$1
          `, [discharge.id]);
        const finalAssignments = await client.query(`
            SELECT ba.id,ba.admission_id,ba.patient_id,ba.bed_id,ba.assigned_by_staff_id,ba.status,ba.ends_at,
                   f.organization_id
            FROM hms.bed_assignments ba
            JOIN hms.beds b ON b.id=ba.bed_id
            JOIN hms.wards w ON w.id=b.ward_id
            JOIN hms.facilities f ON f.id=w.facility_id
            WHERE ba.admission_id=$1 ORDER BY ba.bed_id
          `, [admission.id]);
        const bedStates = await client.query('SELECT id,operational_status FROM hms.beds WHERE id=ANY($1::uuid[]) ORDER BY id', [[source.bed.id, destination.bed.id]]);
        const audit = await client.query(`
            SELECT action,entity_type,entity_id,user_id,organization_id,patient_id,encounter_id,
                   new_values->>'status' AS status,new_values->>'bedId' AS bed_id
            FROM hms.audit_logs
            WHERE organization_id=$1 AND entity_id=ANY($2::uuid[])
            ORDER BY action,entity_id,new_values->>'status'
          `, [organizationId, [admission.id, initialAssignment.id, transfer.id, discharge.id]]);
        assert.equal(finalAdmission.rowCount, 1);
        assert.deepEqual(finalAdmission.rows[0], {
          id: admission.id,
          patient_id: patientId,
          encounter_id: encounterId,
          status: 'discharged',
          admission_number: admission.admissionNumber,
          admitted_by_staff_id: actor.staffId,
          organization_id: organizationId,
        });
        assert.deepEqual(finalEncounter.rows, [{
          id: encounterId,
          patient_id: patientId,
          facility_id: facilityId,
          status: 'completed',
          discharge_disposition: 'home',
        }]);
        assert.equal(finalDischarge.rowCount, 1);
        const persistedDischarge = finalDischarge.rows[0];
        assert.deepEqual({
          id: persistedDischarge.id,
          admission_id: persistedDischarge.admission_id,
          patient_id: persistedDischarge.patient_id,
          encounter_id: persistedDischarge.encounter_id,
          discharged_by_staff_id: persistedDischarge.discharged_by_staff_id,
          disposition: persistedDischarge.disposition,
          organization_id: persistedDischarge.organization_id,
        }, {
          id: discharge.id,
          admission_id: admission.id,
          patient_id: patientId,
          encounter_id: encounterId,
          discharged_by_staff_id: actor.staffId,
          disposition: 'home',
          organization_id: organizationId,
        });
        assert.equal(new Date(persistedDischarge.discharged_at).toISOString(), dischargedAt);
        assert.equal(finalAssignments.rowCount, 2);
        assert.ok(finalAssignments.rows.every((row) => row.status === 'completed' && row.ends_at));
        assert.ok(finalAssignments.rows.every((row) => row.admission_id === admission.id
          && row.patient_id === patientId && row.organization_id === organizationId));
        assert.ok(finalAssignments.rows.some((row) => row.bed_id === source.bed.id));
        assert.ok(finalAssignments.rows.some((row) => row.bed_id === destination.bed.id));
        assert.ok(finalAssignments.rows.every((row) => row.assigned_by_staff_id === actor.staffId));
        assert.deepEqual(bedStates.rows, [
          { id: source.bed.id, operational_status: 'available' },
          { id: destination.bed.id, operational_status: 'available' },
        ].sort((left, right) => left.id.localeCompare(right.id)));

        const eventKeys = audit.rows.map((row) => `${row.action}:${row.entity_id}:${row.status ?? ''}`);
        assert.ok(eventKeys.includes(`admission.created:${admission.id}:admitted`));
        assert.ok(eventKeys.includes(`bed_assignment.created:${initialAssignment.id}:active`));
        assert.ok(eventKeys.includes(`patient_transfer.created:${transfer.id}:requested`));
        for (const status of ['accepted', 'departed', 'arrived', 'completed']) {
          assert.ok(eventKeys.includes(`patient_transfer.status_changed:${transfer.id}:${status}`));
        }
        assert.ok(eventKeys.includes(`admission.discharged:${discharge.id}:discharged`));
        assert.ok(audit.rows.every((row) => row.user_id === actor.appUserId && row.organization_id === organizationId));
        assert.ok(audit.rows.every((row) => row.patient_id === patientId && row.encounter_id === encounterId));
        const transferCompletionAudit = audit.rows.find((row) =>
          row.action === 'patient_transfer.status_changed' && row.entity_id === transfer.id && row.status === 'completed',
        );
        assert.equal(transferCompletionAudit?.bed_id, destination.bed.id);
        const dischargeAudit = audit.rows.find((row) => row.action === 'admission.discharged' && row.entity_id === discharge.id);
        assert.ok(dischargeAudit);
        assert.equal(dischargeAudit.user_id, actor.appUserId);

        return {
          admissionId: admission.id,
          transferId: transfer.id,
          dischargeId: discharge.id,
          transitionStatuses: ['requested', 'accepted', 'departed', 'arrived', 'completed'],
          transferConflictAtomicityVerified: true,
          finalAdmissionStatus: finalAdmission.rows[0].status,
          finalEncounterStatus: finalEncounter.rows[0].status,
          finalActiveAssignments: finalAssignments.rows.filter((row) => row.status === 'active' && !row.ends_at).length,
          auditCount: audit.rowCount,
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

    assert.equal(replay.cleaned, true, 'the helper removed the run-owned disposable database');
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.deepEqual(replay.result.transitionStatuses, ['requested', 'accepted', 'departed', 'arrived', 'completed']);
    assert.equal(replay.result.transferConflictAtomicityVerified, true);
    assert.equal(replay.result.finalAdmissionStatus, 'discharged');
    assert.equal(replay.result.finalEncounterStatus, 'completed');
    assert.equal(replay.result.finalActiveAssignments, 0);
    assert.ok(replay.result.auditCount >= 8);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
