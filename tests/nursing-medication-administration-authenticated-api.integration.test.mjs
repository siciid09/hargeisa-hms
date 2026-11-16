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
const createPermission = 'medication_administrations.create';
const signingKeyId = 'nursing-medication-administration-local-key';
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
const jwksBase = `http://127.0.0.1:${jwksServer.address().port}`;
process.env.SUPABASE_URL = jwksBase;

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
    .setIssuer(`${jwksBase}/auth/v1`)
    .setAudience('authenticated')
    .setSubject(authUserId)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
}

async function postAdministration(route, authUserId, body) {
  const token = await signedToken(authUserId);
  return route.POST(new Request('http://127.0.0.1/api/v1/nursing/medication-administrations', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, organizationId, grants, label) {
  const authUserId = id();
  const appUserId = id();
  const staffId = id();
  const roleId = id();
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `nma-${appUserId.slice(0, 8)}`],
  );
  await client.query(`
    INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
    VALUES($1,$2,$3,$4,'Synthetic', $5, 'active')
  `, [staffId, organizationId, appUserId, `NMA-${staffId.slice(0, 8)}`, label]);
  await client.query(`
    INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
    VALUES($1,$2,$3,$4,true,false)
  `, [roleId, organizationId, `nma-role-${roleId.slice(0, 8)}`, `Synthetic ${label} role`]);
  if (grants.length) {
    const grant = await client.query(`
      INSERT INTO hms.role_permissions(role_id,permission_id)
      SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])
    `, [roleId, grants]);
    assert.equal(grant.rowCount, grants.length, 'clean-install replay must register each synthetic role permission');
  }
  await client.query(`
    INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
    VALUES($1,$2,true,NULL,NULL)
  `, [appUserId, roleId]);
  return { authUserId, appUserId, staffId };
}

test('authenticated Nursing medication administration persists MAR data and enforces permission and organization scope', {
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

      const catalog = await client.query(
        'SELECT code,name,module,description FROM hms.permissions WHERE code=$1',
        [createPermission],
      );
      assert.equal(catalog.rowCount, 1, 'clean-install replay must register the existing medication-administration permission');
      assert.deepEqual(catalog.rows[0], {
        code: 'medication_administrations.create',
        name: 'Create Medication Administrations',
        module: 'pharmacy',
        description: 'Record medication administration events',
      });

      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const route = await import('../src/app/api/v1/nursing/medication-administrations/route.ts');

        const organizationA = id();
        const organizationB = id();
        const facilityA = id();
        const facilityB = id();
        await client.query(`
          INSERT INTO hms.organizations(id,name,timezone)
          VALUES($1,$2,'UTC'),($3,$4,'UTC')
        `, [organizationA, `Synthetic MAR Organization A ${organizationA}`, organizationB, `Synthetic MAR Organization B ${organizationB}`]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active)
          VALUES($1,$2,$3,'Synthetic MAR Facility A',true),($4,$5,$6,'Synthetic MAR Facility B',true)
        `, [facilityA, organizationA, `NMA-${facilityA.slice(0, 8)}`, facilityB, organizationB, `NMA-${facilityB.slice(0, 8)}`]);

        const authorizedA = await createIdentity(client, organizationA, [createPermission], 'MAR Authorized A');
        const deniedA = await createIdentity(client, organizationA, [], 'MAR Denied A');
        const authorizedB = await createIdentity(client, organizationB, [createPermission], 'MAR Authorized B');

        async function createMedicationFixture(organizationId, facilityId, prefix, requestedByStaffId) {
          const patientId = id();
          const encounterId = id();
          const medicationId = id();
          const medicationRequestId = id();
          await client.query(`
            INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata)
            VALUES($1,$2,$3,'Synthetic', 'MAR Patient', 'active','{}'::jsonb)
          `, [patientId, organizationId, `${prefix}-MRN-${patientId.slice(0, 8)}`]);
          await client.query(`
            INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
            VALUES($1,$2,$3,$4,'outpatient','in_progress','{}'::jsonb)
          `, [encounterId, facilityId, patientId, `${prefix}-ENC-${encounterId.slice(0, 8)}`]);
          await client.query(`
            INSERT INTO hms.medications(id,organization_id,code,generic_name,active,metadata)
            VALUES($1,$2,$3,'Synthetic non-clinical medication',true,'{}'::jsonb)
          `, [medicationId, organizationId, `${prefix}-MED-${medicationId.slice(0, 8)}`]);
          await client.query(`
            INSERT INTO hms.medication_requests(
              id,patient_id,encounter_id,medication_id,prescription_number,status,intent,
              requested_by_staff_id,dose_text,dose_quantity,dose_unit,route,reason,instructions
            ) VALUES($1,$2,$3,$4,$5,'active','order',$6,'Synthetic test fixture',1,'tablet','oral',
              'AUTOMATED SYNTHETIC TEST ONLY','AUTOMATED SYNTHETIC TEST ONLY - NOT A CLINICAL DOSING INSTRUCTION')
          `, [medicationRequestId, patientId, encounterId, medicationId,
            `${prefix}-RX-${medicationRequestId.slice(0, 8)}`, requestedByStaffId]);
          return { organizationId, patientId, encounterId, medicationId, medicationRequestId };
        }

        const authorizedFixture = await createMedicationFixture(organizationA, facilityA, 'NMA-AUTH', authorizedA.staffId);
        const deniedFixture = await createMedicationFixture(organizationA, facilityA, 'NMA-DENY', authorizedA.staffId);
        const crossOrganizationFixture = await createMedicationFixture(organizationA, facilityA, 'NMA-XORG', authorizedA.staffId);
        const organizationBFixture = await createMedicationFixture(organizationB, facilityB, 'NMA-ORG-B', authorizedB.staffId);

        async function snapshot() {
          const administrations = await client.query(`
              SELECT COALESCE(jsonb_agg(to_jsonb(ma) ORDER BY ma.id),'[]'::jsonb) AS records
              FROM hms.medication_administrations ma
              JOIN hms.patients p ON p.id=ma.patient_id
              WHERE p.organization_id=ANY($1::uuid[])
            `, [[organizationA, organizationB]]);
          const requests = await client.query(`
              SELECT COALESCE(jsonb_agg(to_jsonb(mr) ORDER BY mr.id),'[]'::jsonb) AS records
              FROM hms.medication_requests mr
              JOIN hms.patients p ON p.id=mr.patient_id
              WHERE p.organization_id=ANY($1::uuid[])
            `, [[organizationA, organizationB]]);
          const audits = await client.query(`
              SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.organization_id,a.occurred_at,a.id),'[]'::jsonb) AS records
              FROM hms.audit_logs a
              WHERE a.organization_id=ANY($1::uuid[])
            `, [[organizationA, organizationB]]);
          return {
            administrations: administrations.rows[0].records,
            medicationRequests: requests.rows[0].records,
            auditHistory: audits.rows[0].records,
          };
        }

        const administeredAt = new Date(Date.now() - 30_000).toISOString();
        const scheduledAt = new Date(Date.now() - 60_000).toISOString();
        const authorizedResponse = await readResponse(await postAdministration(route, authorizedA.authUserId, {
          medicationRequestId: authorizedFixture.medicationRequestId,
          patientId: authorizedFixture.patientId,
          encounterId: authorizedFixture.encounterId,
          medicationId: authorizedFixture.medicationId,
          administeredAt,
          scheduledAt,
          administeredByStaffId: authorizedB.staffId,
          doseQuantity: 1,
          doseUnit: 'tablet',
          route: 'oral',
          status: 'completed',
          note: 'Synthetic medication administration integration fixture',
        }));
        assert.equal(authorizedResponse.status, 201);
        assert.equal(authorizedResponse.body.success, true);
        const administrationId = authorizedResponse.body.data.id;
        assert.ok(administrationId);
        const administration = authorizedResponse.body.data;
        assert.deepEqual({
          medication_request_id: administration.medication_request_id,
          patient_id: administration.patient_id,
          encounter_id: administration.encounter_id,
          medication_id: administration.medication_id,
          administered_by_staff_id: administration.administered_by_staff_id,
          administered_at: new Date(administration.administered_at).toISOString(),
          scheduled_at: new Date(administration.scheduled_at).toISOString(),
          dose_quantity: Number(administration.dose_quantity),
          dose_unit: administration.dose_unit,
          route: administration.route,
          status: administration.status,
        }, {
          medication_request_id: authorizedFixture.medicationRequestId,
          patient_id: authorizedFixture.patientId,
          encounter_id: authorizedFixture.encounterId,
          medication_id: authorizedFixture.medicationId,
          administered_by_staff_id: authorizedA.staffId,
          administered_at: administeredAt,
          scheduled_at: scheduledAt,
          dose_quantity: 1,
          dose_unit: 'tablet',
          route: 'oral',
          status: 'completed',
        });

        const persisted = await client.query(`
          SELECT ma.id,ma.medication_request_id,ma.patient_id,ma.encounter_id,ma.medication_id,
                 ma.administered_by_staff_id,ma.administered_at,ma.scheduled_at,ma.dose_quantity,
                 ma.dose_unit,ma.route,ma.status,ma.not_given_reason,ma.note,
                 p.organization_id
          FROM hms.medication_administrations ma
          JOIN hms.patients p ON p.id=ma.patient_id
          WHERE ma.id=$1
        `, [administrationId]);
        assert.equal(persisted.rowCount, 1);
        assert.deepEqual(persisted.rows[0], {
          id: administrationId,
          medication_request_id: authorizedFixture.medicationRequestId,
          patient_id: authorizedFixture.patientId,
          encounter_id: authorizedFixture.encounterId,
          medication_id: authorizedFixture.medicationId,
          administered_by_staff_id: authorizedA.staffId,
          administered_at: persisted.rows[0].administered_at,
          scheduled_at: persisted.rows[0].scheduled_at,
          dose_quantity: '1',
          dose_unit: 'tablet',
          route: 'oral',
          status: 'completed',
          not_given_reason: null,
          note: 'Synthetic medication administration integration fixture',
          organization_id: organizationA,
        });
        assert.equal(new Date(persisted.rows[0].administered_at).toISOString(), administeredAt);
        assert.equal(new Date(persisted.rows[0].scheduled_at).toISOString(), scheduledAt);

        const audit = await client.query(`
          SELECT organization_id,user_id,action,entity_type,entity_id,patient_id,encounter_id,
                 new_values->>'status' AS status, new_values->>'medicationRequestId' AS medication_request_id
          FROM hms.audit_logs
          WHERE entity_id=$1 AND action='NURSING_MEDICATION_COMPLETED'
        `, [administrationId]);
        assert.equal(audit.rowCount, 1);
        assert.deepEqual(audit.rows[0], {
          organization_id: organizationA,
          user_id: authorizedA.appUserId,
          action: 'NURSING_MEDICATION_COMPLETED',
          entity_type: 'medication_administrations',
          entity_id: administrationId,
          patient_id: authorizedFixture.patientId,
          encounter_id: authorizedFixture.encounterId,
          status: 'completed',
          medication_request_id: authorizedFixture.medicationRequestId,
        });

        const deniedBefore = await snapshot();
        const deniedResponse = await readResponse(await postAdministration(route, deniedA.authUserId, {
          medicationRequestId: deniedFixture.medicationRequestId,
          patientId: deniedFixture.patientId,
          encounterId: deniedFixture.encounterId,
          medicationId: deniedFixture.medicationId,
          administeredAt,
          scheduledAt,
          doseQuantity: 1,
          doseUnit: 'tablet',
          route: 'oral',
          status: 'completed',
        }));
        assert.equal(deniedResponse.status, 403);
        assert.equal(deniedResponse.body.success, false);
        assert.deepEqual(await snapshot(), deniedBefore, 'missing permission must not change MAR rows, medication requests, or audit history');

        const crossOrganizationBefore = await snapshot();
        const crossOrganizationResponse = await readResponse(await postAdministration(route, authorizedB.authUserId, {
          medicationRequestId: crossOrganizationFixture.medicationRequestId,
          patientId: crossOrganizationFixture.patientId,
          encounterId: crossOrganizationFixture.encounterId,
          medicationId: crossOrganizationFixture.medicationId,
          administeredAt,
          scheduledAt,
          doseQuantity: 1,
          doseUnit: 'tablet',
          route: 'oral',
          status: 'completed',
        }));
        assert.equal(crossOrganizationResponse.status, 404);
        assert.equal(crossOrganizationResponse.body.success, false);
        assert.equal(crossOrganizationResponse.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), crossOrganizationBefore, 'Organization B must not create or mutate Organization A MAR or audit records');

        assert.equal(organizationBFixture.organizationId, organizationB);
        return {
          authorizedStatus: authorizedResponse.status,
          deniedStatus: deniedResponse.status,
          crossOrganizationStatus: crossOrganizationResponse.status,
          administrationId,
          authenticatedStaffAttribution: persisted.rows[0].administered_by_staff_id === authorizedA.staffId,
          auditActorAttribution: audit.rows[0].user_id === authorizedA.appUserId,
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
    assert.equal(replay.result.authorizedStatus, 201);
    assert.equal(replay.result.deniedStatus, 403);
    assert.equal(replay.result.crossOrganizationStatus, 404);
    assert.ok(replay.result.administrationId);
    assert.equal(replay.result.authenticatedStaffAttribution, true);
    assert.equal(replay.result.auditActorAttribution, true);
  } finally {
    if (globalForDatabase.pgPool === undefined && previousPool !== undefined) globalForDatabase.pgPool = previousPool;
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
  }
});
