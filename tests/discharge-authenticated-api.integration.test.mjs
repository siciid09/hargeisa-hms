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
const signingKeyId = 'discharge-local-integration-key';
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

async function invokeDischarge(route, admissionId, authUserId, body) {
  const token = await signedToken(authUserId);
  const request = new Request(`http://127.0.0.1/api/v1/admissions/${admissionId}/discharge`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  return route.POST(request, { params: Promise.resolve({ admissionId }) });
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, { organizationId, authUserId, appUserId, staffId, roleId, code, grants }) {
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `dai-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Discharge Actor','active')`,
    [staffId, organizationId, appUserId, `DAI-${staffId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [roleId, organizationId, code, `Synthetic ${code}`],
  );
  const grantsInserted = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
    [roleId, grants],
  );
  assert.equal(grantsInserted.rowCount, grants.length, 'clean-install replay must provide the exact discharge permission');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
     VALUES($1,$2,true,NULL,NULL)`,
    [appUserId, roleId],
  );
}

async function createAdmittedFixture(client, services, { organizationId, facilityId, authUserId, suffix }) {
  const patientId = id();
  const encounterId = id();
  await client.query(`
    INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name)
    VALUES($1,$2,$3,'Synthetic','Discharge Patient')
  `, [patientId, organizationId, `DAI-MRN-${patientId}`]);
  await client.query(`
    INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status)
    VALUES($1,$2,$3,$4,'inpatient','in_progress')
  `, [encounterId, facilityId, patientId, `DAI-ENC-${encounterId}`]);

  const ward = await services.createWardService(organizationId, {
    facilityId,
    code: `DAI-W-${suffix}-${id().slice(0, 8)}`,
    name: `Synthetic discharge ward ${suffix}`,
    active: true,
  });
  const room = await services.createRoomService(organizationId, {
    wardId: ward.id,
    roomNumber: `DAI-R-${suffix}-${id().slice(0, 8)}`,
    active: true,
  });
  const bed = await services.createBedService(organizationId, {
    wardId: ward.id,
    roomId: room.id,
    bedNumber: `DAI-B-${suffix}-${id().slice(0, 8)}`,
    active: true,
    operationalStatus: 'available',
  });
  const admission = await services.createAdmissionService(organizationId, authUserId, {
    encounterId,
    patientId,
    admissionType: 'inpatient',
    admittedAt: new Date().toISOString(),
  });
  const assignment = await services.createBedAssignmentService(
    organizationId,
    authUserId,
    admission.id,
    { bedId: bed.id, reasonForChange: `Synthetic discharge fixture ${suffix}` },
  );

  const openTasks = await client.query(`
    SELECT count(*)::integer AS count
    FROM hms.nursing_tasks
    WHERE patient_id=$1
      AND (admission_id=$2 OR (admission_id IS NULL AND encounter_id=$3))
      AND status IN ('pending','in_progress')
  `, [patientId, admission.id, encounterId]);
  assert.equal(openTasks.rows[0].count, 0, 'synthetic discharge fixture must have no unresolved Nursing task');

  return { patientId, encounterId, admissionId: admission.id, assignmentId: assignment.id, bedId: bed.id };
}

async function snapshot(client, organizationId, fixture) {
  const admission = await client.query(`
    SELECT id,status,discharged_at::text,discharge_disposition
    FROM hms.admissions WHERE id=$1
  `, [fixture.admissionId]);
  const encounter = await client.query(`
    SELECT id,status,ended_at::text,discharge_disposition
    FROM hms.encounters WHERE id=$1
  `, [fixture.encounterId]);
  const discharges = await client.query(`
    SELECT d.id,d.admission_id,d.discharged_by_staff_id,d.discharged_at::text,d.disposition,
           f.organization_id
    FROM hms.discharges d
    JOIN hms.admissions a ON a.id=d.admission_id
    JOIN hms.encounters e ON e.id=a.encounter_id
    JOIN hms.facilities f ON f.id=e.facility_id
    WHERE d.admission_id=$1 ORDER BY d.id
  `, [fixture.admissionId]);
  const assignments = await client.query(`
    SELECT ba.id,ba.bed_id,ba.assigned_by_staff_id,ba.status,ba.ends_at::text,
           f.organization_id
    FROM hms.bed_assignments ba
    JOIN hms.admissions a ON a.id=ba.admission_id
    JOIN hms.encounters e ON e.id=a.encounter_id
    JOIN hms.facilities f ON f.id=e.facility_id
    WHERE ba.admission_id=$1 ORDER BY ba.id
  `, [fixture.admissionId]);
  const beds = await client.query(`
    SELECT id,operational_status FROM hms.beds WHERE id=$1
  `, [fixture.bedId]);
  const audits = await client.query(`
    SELECT action,entity_type,entity_id,user_id,new_values::text AS new_values
    FROM hms.audit_logs
    WHERE organization_id=$1 AND patient_id=$2
    ORDER BY action,entity_type,entity_id
  `, [organizationId, fixture.patientId]);
  return {
    admission: admission.rows,
    encounter: encounter.rows,
    discharges: discharges.rows,
    assignments: assignments.rows,
    beds: beds.rows,
    audits: audits.rows,
  };
}

test('discharge API verifies JWT/RBAC, completes inpatient state, and isolates organizations', {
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

      const permission = await client.query(
        'SELECT code FROM hms.permissions WHERE code=$1',
        ['discharges.create'],
      );
      assert.equal(permission.rowCount, 1, 'clean-install replay must register discharges.create');

      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const route = await import('../src/app/api/v1/admissions/[admissionId]/discharge/route.ts');
        const services = {
          createWardService: (await import('../src/modules/wards/ward.service.ts')).createWardService,
          createRoomService: (await import('../src/modules/rooms/room.service.ts')).createRoomService,
          createBedService: (await import('../src/modules/beds/bed.service.ts')).createBedService,
          createAdmissionService: (await import('../src/modules/admissions/admission.service.ts')).createAdmissionService,
          createBedAssignmentService: (await import('../src/modules/bed-assignments/bed-assignment.service.ts')).createBedAssignmentService,
        };

        const organizationA = id();
        const organizationB = id();
        const facilityA = id();
        const facilityB = id();
        const authorized = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const missingPermission = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const organizationBUser = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const userSpecs = [
          { organizationId: organizationA, ...authorized, code: `discharge-authorized-${id()}`, grants: ['discharges.create'] },
          { organizationId: organizationA, ...missingPermission, code: `discharge-no-grant-${id()}`, grants: [] },
          { organizationId: organizationB, ...organizationBUser, code: `discharge-other-org-${id()}`, grants: ['discharges.create'] },
        ];

        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2),($3,$4)', [
          organizationA, `Synthetic Discharge A ${organizationA}`,
          organizationB, `Synthetic Discharge B ${organizationB}`,
        ]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES
            ($1,$2,$3,'Synthetic discharge facility A',true),
            ($4,$5,$6,'Synthetic discharge facility B',true)
        `, [facilityA, organizationA, `DAI-${facilityA.slice(0, 8)}`, facilityB, organizationB, `DAI-${facilityB.slice(0, 8)}`]);
        for (const spec of userSpecs) await createIdentity(client, spec);

        const fixtureAuthorized = await createAdmittedFixture(client, services, {
          organizationId: organizationA, facilityId: facilityA, authUserId: authorized.authUserId, suffix: 'authorized',
        });
        const fixtureDenied = await createAdmittedFixture(client, services, {
          organizationId: organizationA, facilityId: facilityA, authUserId: authorized.authUserId, suffix: 'denied',
        });
        const fixtureCrossOrganization = await createAdmittedFixture(client, services, {
          organizationId: organizationA, facilityId: facilityA, authUserId: authorized.authUserId, suffix: 'cross-org',
        });

        const dischargedAt = new Date().toISOString();
        const body = {
          dischargedAt,
          disposition: 'home',
          dischargeInstructions: 'Synthetic integration-test instructions',
          finalDiagnosisSummary: 'Synthetic test diagnosis',
        };

        const deniedBefore = await snapshot(client, organizationA, fixtureDenied);
        const denied = await readResponse(await invokeDischarge(route, fixtureDenied.admissionId, missingPermission.authUserId, body));
        assert.equal(denied.status, 403);
        assert.equal(denied.body.success, false);
        assert.equal(denied.body.error.code, 'ForbiddenError');
        assert.deepEqual(
          await snapshot(client, organizationA, fixtureDenied),
          deniedBefore,
          'missing discharge permission must leave discharge, admission, encounter, assignment, bed and audit state unchanged',
        );

        const crossOrganizationBefore = await snapshot(client, organizationA, fixtureCrossOrganization);
        const crossOrganization = await readResponse(await invokeDischarge(
          route,
          fixtureCrossOrganization.admissionId,
          organizationBUser.authUserId,
          body,
        ));
        assert.equal(crossOrganization.status, 404);
        assert.equal(crossOrganization.body.success, false);
        assert.equal(crossOrganization.body.error.code, 'NotFoundError');
        assert.deepEqual(
          await snapshot(client, organizationA, fixtureCrossOrganization),
          crossOrganizationBefore,
          'Organization B must not change Organization A discharge or inpatient state',
        );

        const authorizedResponse = await readResponse(await invokeDischarge(
          route,
          fixtureAuthorized.admissionId,
          authorized.authUserId,
          body,
        ));
        assert.equal(authorizedResponse.status, 201);
        assert.equal(authorizedResponse.body.success, true);
        const discharge = authorizedResponse.body.data;
        assert.equal(discharge.admissionId, fixtureAuthorized.admissionId);
        assert.equal(discharge.patientId, fixtureAuthorized.patientId);
        assert.equal(discharge.encounterId, fixtureAuthorized.encounterId);
        assert.equal(discharge.dischargedByStaffId, authorized.staffId);
        assert.equal(discharge.disposition, body.disposition);

        const persisted = await snapshot(client, organizationA, fixtureAuthorized);
        assert.equal(persisted.admission.length, 1);
        assert.equal(persisted.admission[0].status, 'discharged');
        assert.equal(persisted.admission[0].discharge_disposition, 'home');
        assert.equal(persisted.encounter.length, 1);
        assert.equal(persisted.encounter[0].status, 'completed');
        assert.equal(persisted.encounter[0].discharge_disposition, 'home');
        assert.equal(persisted.discharges.length, 1);
        assert.equal(persisted.discharges[0].id, discharge.id);
        assert.equal(persisted.discharges[0].admission_id, fixtureAuthorized.admissionId);
        assert.equal(persisted.discharges[0].discharged_by_staff_id, authorized.staffId);
        assert.equal(new Date(persisted.discharges[0].discharged_at).toISOString(), dischargedAt);
        assert.equal(persisted.discharges[0].disposition, 'home');
        assert.equal(persisted.discharges[0].organization_id, organizationA);
        assert.equal(persisted.assignments.length, 1);
        assert.equal(persisted.assignments[0].id, fixtureAuthorized.assignmentId);
        assert.equal(persisted.assignments[0].bed_id, fixtureAuthorized.bedId);
        assert.equal(persisted.assignments[0].assigned_by_staff_id, authorized.staffId);
        assert.equal(persisted.assignments[0].status, 'completed');
        assert.equal(persisted.assignments[0].organization_id, organizationA);
        assert.ok(persisted.assignments[0].ends_at, 'discharge must close the active bed assignment');
        assert.deepEqual(persisted.beds, [{ id: fixtureAuthorized.bedId, operational_status: 'available' }]);

        const dischargeAudit = persisted.audits.filter((event) =>
          event.action === 'admission.discharged' && event.entity_id === discharge.id,
        );
        assert.equal(dischargeAudit.length, 1);
        assert.equal(dischargeAudit[0].entity_type, 'discharge');
        assert.equal(dischargeAudit[0].user_id, authorized.appUserId);
        assert.deepEqual(JSON.parse(dischargeAudit[0].new_values), {
          admissionId: fixtureAuthorized.admissionId,
          status: 'discharged',
          disposition: 'home',
          dischargedAt,
        });

        return {
          dischargeStatus: authorizedResponse.status,
          deniedStatus: denied.status,
          crossOrganizationStatus: crossOrganization.status,
          admissionStatus: persisted.admission[0].status,
          encounterStatus: persisted.encounter[0].status,
          auditUserId: dischargeAudit[0].user_id,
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
    assert.equal(replay.result.dischargeStatus, 201);
    assert.equal(replay.result.deniedStatus, 403);
    assert.equal(replay.result.crossOrganizationStatus, 404);
    assert.equal(replay.result.admissionStatus, 'discharged');
    assert.equal(replay.result.encounterStatus, 'completed');
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
