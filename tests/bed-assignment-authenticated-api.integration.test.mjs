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
const signingKeyId = 'bed-assignment-local-integration-key';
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

async function invokeCreate(route, admissionId, authUserId, body) {
  const token = await signedToken(authUserId);
  const request = new Request(`http://127.0.0.1/api/v1/admissions/${admissionId}/bed-assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return route.POST(request, { params: Promise.resolve({ admissionId }) });
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, { organizationId, authUserId, appUserId, staffId, roleId, grant }) {
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `bai-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Bed Assignment Actor','active')`,
    [staffId, organizationId, appUserId, `BAI-${staffId.slice(0, 8)}`],
  );
  const roleCode = `bed-assignment-${id()}`;
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [roleId, organizationId, roleCode, `Synthetic ${roleCode}`],
  );
  if (grant) {
    const grantResult = await client.query(
      `INSERT INTO hms.role_permissions(role_id,permission_id)
       SELECT $1,p.id FROM hms.permissions p WHERE p.code='bed_assignments.create'`,
      [roleId],
    );
    assert.equal(grantResult.rowCount, 1, 'clean-install replay must register bed_assignments.create');
  }
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
     VALUES($1,$2,true,NULL,NULL)`,
    [appUserId, roleId],
  );
  return { authUserId, appUserId, staffId };
}

async function createSyntheticOrganization(client, organizationId, label) {
  await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2)', [
    organizationId,
    `Synthetic Bed Assignment ${label} ${organizationId}`,
  ]);
  const facilityId = id();
  await client.query(
    `INSERT INTO hms.facilities(id,organization_id,code,name,active)
     VALUES($1,$2,$3,$4,true)`,
    [facilityId, organizationId, `BAI-${facilityId.slice(0, 8)}`, `Synthetic facility ${label}`],
  );
  return { organizationId, facilityId };
}

async function createSyntheticAdmission(client, services, organization, label) {
  const patientId = id();
  const encounterId = id();
  await client.query(`
    INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name)
    VALUES($1,$2,$3,'Synthetic',$4)
  `, [patientId, organization.organizationId, `BAI-MRN-${patientId}`, `Patient ${label}`]);
  await client.query(`
    INSERT INTO hms.encounters(
      id,facility_id,patient_id,encounter_number,encounter_type,status
    ) VALUES($1,$2,$3,$4,'inpatient','in_progress')
  `, [encounterId, organization.facilityId, patientId, `BAI-ENC-${encounterId}`]);
  const admission = await services.createAdmissionService(
    organization.organizationId,
    organization.authUserId,
    { encounterId, patientId, admissionType: 'inpatient', admittedAt: new Date().toISOString() },
  );
  assert.equal(admission.status, 'admitted');
  return admission;
}

test('bed assignment API enforces JWT permissions and organization scope against a disposable database', {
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

        process.env.DATABASE_URL = targetUrl;
        const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
        if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
        else delete process.env.DATABASE_CA_FILE;
        delete globalForDatabase.pgPool;

        let pool;
        try {
          ({ pool } = await import('../src/lib/database.ts'));
          const route = await import('../src/app/api/v1/admissions/[admissionId]/bed-assignments/route.ts');
          const services = {
            createAdmissionService: (await import('../src/modules/admissions/admission.service.ts')).createAdmissionService,
            createWardService: (await import('../src/modules/wards/ward.service.ts')).createWardService,
            createRoomService: (await import('../src/modules/rooms/room.service.ts')).createRoomService,
            createBedService: (await import('../src/modules/beds/bed.service.ts')).createBedService,
            searchBedsService: (await import('../src/modules/beds/bed.service.ts')).searchBedsService,
          };

          const permissionCatalog = await client.query(
            `SELECT code FROM hms.permissions WHERE code='bed_assignments.create'`,
          );
          assert.equal(permissionCatalog.rowCount, 1, 'clean-install replay must register bed_assignments.create');

          const organizationA = await createSyntheticOrganization(client, id(), 'A');
          const organizationB = await createSyntheticOrganization(client, id(), 'B');
          const authorizedA = await createIdentity(client, {
            organizationId: organizationA.organizationId, authUserId: id(), appUserId: id(), staffId: id(), roleId: id(), grant: true,
          });
          const noPermissionA = await createIdentity(client, {
            organizationId: organizationA.organizationId, authUserId: id(), appUserId: id(), staffId: id(), roleId: id(), grant: false,
          });
          const authorizedB = await createIdentity(client, {
            organizationId: organizationB.organizationId, authUserId: id(), appUserId: id(), staffId: id(), roleId: id(), grant: true,
          });
          organizationA.authUserId = authorizedA.authUserId;
          organizationB.authUserId = authorizedB.authUserId;

          const wardA = await services.createWardService(organizationA.organizationId, {
            facilityId: organizationA.facilityId, code: `BAI-W-${id().slice(0, 8)}`, name: 'Synthetic ward A', active: true,
          });
          const roomA = await services.createRoomService(organizationA.organizationId, {
            wardId: wardA.id, roomNumber: `BAI-R-${id().slice(0, 8)}`, active: true,
          });
          const bedA = await services.createBedService(organizationA.organizationId, {
            wardId: wardA.id, roomId: roomA.id, bedNumber: `BAI-B-${id().slice(0, 8)}`, active: true, operationalStatus: 'available',
          });
          const wardB = await services.createWardService(organizationB.organizationId, {
            facilityId: organizationB.facilityId, code: `BAI-W-${id().slice(0, 8)}`, name: 'Synthetic ward B', active: true,
          });
          const roomB = await services.createRoomService(organizationB.organizationId, {
            wardId: wardB.id, roomNumber: `BAI-R-${id().slice(0, 8)}`, active: true,
          });
          const bedB = await services.createBedService(organizationB.organizationId, {
            wardId: wardB.id, roomId: roomB.id, bedNumber: `BAI-B-${id().slice(0, 8)}`, active: true, operationalStatus: 'available',
          });
          const admissionA = await createSyntheticAdmission(client, services, { ...organizationA, authUserId: authorizedA.authUserId }, 'A');
          const admissionB = await createSyntheticAdmission(client, services, { ...organizationB, authUserId: authorizedB.authUserId }, 'B');

          const availableBefore = await services.searchBedsService(organizationA.organizationId, {
            active: true, operationalStatus: 'available', availableOnly: true, page: 1, limit: 100,
          });
          assert.ok(availableBefore.data.some((bed) => bed.id === bedA.id));

          const snapshotA = async () => {
            const admission = await client.query(`
                SELECT a.id,a.patient_id,a.encounter_id,a.status
                FROM hms.admissions a JOIN hms.encounters e ON e.id=a.encounter_id
                JOIN hms.facilities f ON f.id=e.facility_id
                WHERE a.id=$1 AND f.organization_id=$2
              `, [admissionA.id, organizationA.organizationId]);
            const bed = await client.query(`
                SELECT b.id,b.operational_status,
                  (SELECT count(*)::integer FROM hms.bed_assignments ba
                   WHERE ba.bed_id=b.id AND ba.status='active' AND ba.ends_at IS NULL) AS active_assignments
                FROM hms.beds b WHERE b.id=$1
              `, [bedA.id]);
            const assignments = await client.query(`
                SELECT ba.id,ba.admission_id,ba.patient_id,ba.bed_id,ba.assigned_by_staff_id,ba.status,ba.ends_at,
                       admission_facility.organization_id AS admission_organization_id,
                       bed_facility.organization_id AS bed_organization_id
                FROM hms.bed_assignments ba
                JOIN hms.admissions a ON a.id=ba.admission_id
                JOIN hms.encounters e ON e.id=a.encounter_id
                JOIN hms.facilities admission_facility ON admission_facility.id=e.facility_id
                JOIN hms.beds b ON b.id=ba.bed_id
                JOIN hms.wards w ON w.id=b.ward_id
                JOIN hms.facilities bed_facility ON bed_facility.id=w.facility_id
                WHERE a.id=$1 AND admission_facility.organization_id=$2
                ORDER BY ba.id
              `, [admissionA.id, organizationA.organizationId]);
            const audit = await client.query(`
                SELECT action,entity_type,entity_id,user_id,organization_id,
                       new_values->>'admissionId' AS admission_id,
                       new_values->>'bedId' AS bed_id,
                       new_values->>'status' AS assignment_status
                FROM hms.audit_logs
                WHERE organization_id=$1 AND entity_type='bed_assignment' AND patient_id=$2
                ORDER BY entity_id,action
              `, [organizationA.organizationId, admissionA.patientId]);
            assert.equal(admission.rowCount, 1);
            assert.equal(bed.rowCount, 1);
            return {
              admission: admission.rows[0],
              bed: bed.rows[0],
              assignments: assignments.rows,
              audit: audit.rows,
            };
          };

          const beforeMissingPermission = await snapshotA();
          assert.equal(beforeMissingPermission.assignments.length, 0);
          assert.equal(beforeMissingPermission.audit.length, 0);
          const denied = await readResponse(await invokeCreate(route, admissionA.id, noPermissionA.authUserId, {
            bedId: bedA.id, reasonForChange: 'Synthetic denied assignment',
          }));
          assert.equal(denied.status, 403);
          assert.equal(denied.body.success, false);
          assert.equal(denied.body.error.code, 'ForbiddenError');
          assert.deepEqual(await snapshotA(), beforeMissingPermission, 'missing permission must not create an assignment, change occupancy, or write an assignment audit event');

          const created = await readResponse(await invokeCreate(route, admissionA.id, authorizedA.authUserId, {
            bedId: bedA.id, reasonForChange: 'Synthetic authorized assignment',
          }));
          assert.equal(created.status, 201);
          assert.equal(created.body.success, true);
          assert.equal(created.body.data.admissionId, admissionA.id);
          assert.equal(created.body.data.patientId, admissionA.patientId);
          assert.equal(created.body.data.bedId, bedA.id);
          assert.equal(created.body.data.assignedByStaffId, authorizedA.staffId);
          assert.equal(created.body.data.status, 'active');
          const assignmentId = created.body.data.id;

          const afterCreated = await snapshotA();
          assert.equal(afterCreated.assignments.length, 1);
          assert.deepEqual(afterCreated.assignments[0], {
            id: assignmentId,
            admission_id: admissionA.id,
            patient_id: admissionA.patientId,
            bed_id: bedA.id,
            assigned_by_staff_id: authorizedA.staffId,
            status: 'active',
            ends_at: null,
            admission_organization_id: organizationA.organizationId,
            bed_organization_id: organizationA.organizationId,
          });
          assert.equal(afterCreated.bed.operational_status, 'available', 'bed operational status is not mutated; occupancy is represented by an active assignment');
          assert.equal(afterCreated.bed.active_assignments, 1);
          assert.deepEqual(afterCreated.audit, [{
            action: 'bed_assignment.created',
            entity_type: 'bed_assignment',
            entity_id: assignmentId,
            user_id: authorizedA.appUserId,
            organization_id: organizationA.organizationId,
            admission_id: admissionA.id,
            bed_id: bedA.id,
            assignment_status: 'active',
          }]);
          const availableAfter = await services.searchBedsService(organizationA.organizationId, {
            active: true, operationalStatus: 'available', availableOnly: true, page: 1, limit: 100,
          });
          assert.ok(!availableAfter.data.some((bed) => bed.id === bedA.id), 'available-only search must exclude the actively assigned bed');

          const crossOrganization = await readResponse(await invokeCreate(route, admissionA.id, authorizedB.authUserId, {
            bedId: bedB.id, reasonForChange: 'Synthetic cross-organization assignment attempt',
          }));
          assert.equal(crossOrganization.status, 404);
          assert.equal(crossOrganization.body.success, false);
          assert.equal(crossOrganization.body.error.code, 'NotFoundError');
          assert.deepEqual(await snapshotA(), afterCreated, 'Organization B must not change Organization A admission, assignment, bed occupancy, or audit state');

          const admissionBState = await client.query(`
            SELECT a.id,a.status FROM hms.admissions a WHERE a.id=$1
          `, [admissionB.id]);
          assert.equal(admissionBState.rowCount, 1);

          return {
            authorizedStatus: created.status,
            missingPermissionStatus: denied.status,
            crossOrganizationStatus: crossOrganization.status,
            assignmentId,
            auditCount: afterCreated.audit.length,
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
      },
    });

    assert.equal(replay.cleaned, true);
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.equal(replay.result.authorizedStatus, 201);
    assert.equal(replay.result.missingPermissionStatus, 403);
    assert.equal(replay.result.crossOrganizationStatus, 404);
    assert.equal(replay.result.auditCount, 1);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
