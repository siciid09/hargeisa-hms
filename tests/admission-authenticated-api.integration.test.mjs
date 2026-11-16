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
const signingKeyId = 'admission-local-integration-key';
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

async function invokeCreateAdmission(route, authUserId, body, key = id()) {
  const token = await signedToken(authUserId);
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
  if (key !== null) headers['Idempotency-Key'] = key;
  const request = new Request('http://127.0.0.1/api/v1/admissions', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return route.POST(request);
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, { organizationId, authUserId, appUserId, staffId, roleId, grants }) {
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `adm-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Admission Actor','active')`,
    [staffId, organizationId, appUserId, `ADM-${staffId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [roleId, organizationId, `admission-${roleId.slice(0, 8)}`, 'Synthetic Admission API Role'],
  );
  const insertedGrants = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
    [roleId, grants],
  );
  assert.equal(insertedGrants.rowCount, grants.length, 'clean-install replay must register each requested permission');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
     VALUES($1,$2,true,NULL,NULL)`,
    [appUserId, roleId],
  );
  return { authUserId, appUserId, staffId, roleId };
}

test('admission creation API verifies JWT/RBAC, organization scope, sequence, and audit attribution', {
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
        const route = await import('../src/app/api/v1/admissions/route.ts');

        const organizationA = id();
        const organizationB = id();
        const authorized = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const missingPermission = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const organizationBActor = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const facilityA = id();
        const encounters = [id(), id(), id()];
        const patients = [id(), id(), id()];

        const catalog = await client.query(
          'SELECT code,name,module,description FROM hms.permissions WHERE code=$1',
          ['admissions.create'],
        );
        assert.deepEqual(catalog.rows, [{
          code: 'admissions.create',
          name: 'Create Admissions',
          module: 'admissions',
          description: 'Allows creating admissions',
        }], 'clean-install replay must register the authoritative admissions.create catalog entry');

        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2),($3,$4)', [
          organizationA, `Synthetic Admission A ${organizationA}`,
          organizationB, `Synthetic Admission B ${organizationB}`,
        ]);
        await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name,active)
          VALUES($1,$2,$3,'Synthetic Admission Facility A',true)`, [
          facilityA, organizationA, `ADM-${facilityA.slice(0, 8)}`,
        ]);
        await createIdentity(client, { organizationId: organizationA, ...authorized, grants: ['admissions.create'] });
        await createIdentity(client, { organizationId: organizationA, ...missingPermission, grants: [] });
        await createIdentity(client, { organizationId: organizationB, ...organizationBActor, grants: ['admissions.create'] });

        for (let index = 0; index < encounters.length; index++) {
          const organizationId = organizationA;
          const facilityId = facilityA;
          const patientId = patients[index];
          const encounterId = encounters[index];
          await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata)
            VALUES($1,$2,$3,'Synthetic','Admission Patient','active','{}'::jsonb)`, [
            patientId, organizationId, `ADM-MRN-${patientId.slice(0, 8)}`,
          ]);
          await client.query(`INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
            VALUES($1,$2,$3,$4,'inpatient','in_progress','{}'::jsonb)`, [
            encounterId, facilityId, patientId, `ADM-ENC-${encounterId.slice(0, 8)}`,
          ]);
        }

        const admittedAt = new Date(Date.now() - 60_000).toISOString();
        const bodyFor = (index) => ({
          encounterId: encounters[index],
          patientId: patients[index],
          admissionType: 'inpatient',
          admissionSource: 'synthetic integration fixture',
          admissionReason: 'Synthetic API integration admission',
          admittedAt,
        });

        const snapshot = async (encounterId) => {
          const encounterResult = await client.query(`SELECT e.id,e.facility_id,e.patient_id,e.status,f.organization_id
              FROM hms.encounters e JOIN hms.facilities f ON f.id=e.facility_id WHERE e.id=$1`, [encounterId]);
          const admissionResult = await client.query(`SELECT a.id,a.encounter_id,a.patient_id,a.admission_number,a.admitted_by_staff_id,a.status,a.admitted_at::text
              FROM hms.admissions a WHERE a.encounter_id=$1 ORDER BY a.id`, [encounterId]);
          const sequenceResult = await client.query(`SELECT sequence_key,prefix,next_value,padding,reset_period
              FROM hms.number_sequences WHERE organization_id=$1 AND facility_id=$2 AND sequence_key='ADM'`, [organizationA, facilityA]);
          const auditResult = await client.query(`SELECT id,user_id,patient_id,encounter_id,action,entity_type,entity_id,old_values,new_values
              FROM hms.audit_logs WHERE organization_id=$1 AND encounter_id=$2 ORDER BY id`, [organizationA, encounterId]);
          const idempotencyResult = await client.query(`SELECT id,organization_id,actor_user_id,encounter_id,patient_id,idempotency_key,request_hash,request_status,admission_id,response_json
              FROM hms.admission_creation_requests WHERE encounter_id=$1 ORDER BY id`, [encounterId]);
          return {
            encounter: encounterResult.rows,
            admissions: admissionResult.rows,
            sequence: sequenceResult.rows,
            audits: auditResult.rows,
            idempotencyRequests: idempotencyResult.rows,
          };
        };

        const beforeMissingKey = await snapshot(encounters[0]);
        const missingKey = await readResponse(await invokeCreateAdmission(route, authorized.authUserId, bodyFor(0), null));
        assert.equal(missingKey.status, 400);
        assert.equal(missingKey.body.error.code, 'ValidationError');
        assert.deepEqual(await snapshot(encounters[0]), beforeMissingKey, 'admission creation rejects a missing idempotency key without changing persisted state');

        const created = await readResponse(await invokeCreateAdmission(route, authorized.authUserId, bodyFor(0)));
        assert.equal(created.status, 201);
        assert.equal(created.body.success, true);
        assert.equal(created.body.data.encounterId, encounters[0]);
        assert.equal(created.body.data.patientId, patients[0]);
        assert.equal(created.body.data.status, 'admitted');
        assert.equal(created.body.data.admittedByStaffId, authorized.staffId);
        assert.equal(created.body.data.admissionNumber, 'ADM-000001', 'first admission uses the source-defined ADM prefix and six-digit sequence');

        const persisted = await client.query(`SELECT a.id,a.encounter_id,a.patient_id,a.admission_number,a.admitted_by_staff_id,a.status,
              f.organization_id,e.status AS encounter_status
          FROM hms.admissions a
          JOIN hms.encounters e ON e.id=a.encounter_id
          JOIN hms.facilities f ON f.id=e.facility_id
          WHERE a.id=$1`, [created.body.data.id]);
        assert.deepEqual(persisted.rows, [{
          id: created.body.data.id,
          encounter_id: encounters[0],
          patient_id: patients[0],
          admission_number: 'ADM-000001',
          admitted_by_staff_id: authorized.staffId,
          status: 'admitted',
          organization_id: organizationA,
          encounter_status: 'in_progress',
        }]);
        const createdAudit = await client.query(`SELECT user_id,patient_id,encounter_id,action,entity_type,entity_id,old_values,new_values
          FROM hms.audit_logs WHERE organization_id=$1 AND action='admission.created' AND entity_id=$2`, [organizationA, created.body.data.id]);
        assert.deepEqual(createdAudit.rows, [{
          user_id: authorized.appUserId,
          patient_id: patients[0],
          encounter_id: encounters[0],
          action: 'admission.created',
          entity_type: 'admission',
          entity_id: created.body.data.id,
          old_values: null,
          new_values: { admissionNumber: 'ADM-000001', status: 'admitted', admissionType: 'inpatient' },
        }]);
        const sequenceAfterCreate = await client.query(`SELECT prefix,next_value,padding FROM hms.number_sequences
          WHERE organization_id=$1 AND facility_id=$2 AND sequence_key='ADM'`, [organizationA, facilityA]);
        assert.deepEqual(sequenceAfterCreate.rows, [{ prefix: 'ADM-', next_value: '2', padding: 6 }]);

        const beforeMissingPermission = await snapshot(encounters[1]);
        const denied = await readResponse(await invokeCreateAdmission(route, missingPermission.authUserId, bodyFor(1)));
        assert.equal(denied.status, 403);
        assert.equal(denied.body.success, false);
        assert.equal(denied.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(encounters[1]), beforeMissingPermission,
          'missing admissions.create permission must not create an admission, consume a sequence, or write an audit event');

        const beforeCrossOrganization = await snapshot(encounters[2]);
        const crossOrganization = await readResponse(await invokeCreateAdmission(route, organizationBActor.authUserId, bodyFor(2)));
        assert.equal(crossOrganization.status, 404);
        assert.equal(crossOrganization.body.success, false);
        assert.equal(crossOrganization.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(encounters[2]), beforeCrossOrganization,
          'an Organization B user must not create an admission against an Organization A encounter or mutate A sequence/audit state');

        return {
          createdStatus: created.status,
          createdAdmissionNumber: created.body.data.admissionNumber,
          deniedStatus: denied.status,
          crossOrganizationStatus: crossOrganization.status,
          auditActorUserId: createdAudit.rows[0].user_id,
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
    assert.equal(replay.result.createdAdmissionNumber, 'ADM-000001');
    assert.equal(replay.result.deniedStatus, 403);
    assert.equal(replay.result.crossOrganizationStatus, 404);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
