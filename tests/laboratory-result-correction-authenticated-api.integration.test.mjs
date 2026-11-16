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
const permission = 'lab_results.correct';
const permissionMetadata = {
  code: permission,
  name: 'Correct Final Laboratory Results',
  module: 'laboratory',
  description: 'Create an audited correction to a finalized result',
};
const signingKeyId = 'laboratory-result-correction-local-integration-key';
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

async function callRoute(route, { url, authUserId, body = {}, params = {} }) {
  const token = await signedToken(authUserId);
  const request = new Request(`http://127.0.0.1${url}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return route.POST(request, { params: Promise.resolve(params) });
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, { organizationId, grants }) {
  const authUserId = id();
  const appUserId = id();
  const staffId = id();
  const roleId = id();
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `lrc-${appUserId.slice(0, 8)}`],
  );
  await client.query(`
    INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
    VALUES($1,$2,$3,$4,'Synthetic','Laboratory Actor','active')
  `, [staffId, organizationId, appUserId, `LRC-${staffId.slice(0, 8)}`]);
  await client.query(`
    INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
    VALUES($1,$2,$3,$4,true,false)
  `, [roleId, organizationId, `lrc-role-${roleId.slice(0, 8)}`, `Synthetic Laboratory Role ${roleId.slice(0, 8)}`]);
  if (grants.length) {
    const grant = await client.query(`
      INSERT INTO hms.role_permissions(role_id,permission_id)
      SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])
    `, [roleId, grants]);
    assert.equal(grant.rowCount, grants.length, 'clean-install replay must supply each synthetic role permission');
  }
  await client.query(`
    INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
    VALUES($1,$2,true,NULL,NULL)
  `, [appUserId, roleId]);
  return { authUserId, appUserId, staffId };
}

test('authenticated Laboratory result correction archives the prior version and enforces permission and tenant scope', {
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
        [permission],
      );
      assert.deepEqual(catalog.rows, [permissionMetadata], 'clean-install replay must register the authoritative permission catalog record');

      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const resultActionRoute = await import('../src/app/api/v1/lab-results/[labResultId]/[action]/route.ts');

        const organizationA = id();
        const organizationB = id();
        const facilityA = id();
        const facilityB = id();
        await client.query('INSERT INTO hms.organizations(id,name,timezone) VALUES($1,$2,$3),($4,$5,$6)', [
          organizationA, `Synthetic Laboratory Correction A ${organizationA}`, 'UTC',
          organizationB, `Synthetic Laboratory Correction B ${organizationB}`, 'UTC',
        ]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES
            ($1,$2,$3,'Synthetic laboratory correction facility A',true),
            ($4,$5,$6,'Synthetic laboratory correction facility B',true)
        `, [facilityA, organizationA, `LRC-${facilityA.slice(0, 8)}`, facilityB, organizationB, `LRC-${facilityB.slice(0, 8)}`]);

        const correctionActor = await createIdentity(client, { organizationId: organizationA, grants: [permission] });
        const deniedActor = await createIdentity(client, { organizationId: organizationA, grants: [] });

        const patientA = id();
        const patientB = id();
        const encounterA = id();
        const encounterB = id();
        const testA = id();
        const testB = id();
        await client.query(`
          INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,status,metadata)
          VALUES($1,$2,$3,'Synthetic Correction Patient A','active','{}'::jsonb),
                ($4,$5,$6,'Synthetic Correction Patient B','active','{}'::jsonb)
        `, [patientA, organizationA, `LRC-MRN-${patientA.slice(0, 8)}`, patientB, organizationB, `LRC-MRN-${patientB.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
          VALUES($1,$2,$3,$4,'outpatient','in_progress','{}'::jsonb),
                ($5,$6,$7,$8,'outpatient','in_progress','{}'::jsonb)
        `, [encounterA, facilityA, patientA, `LRC-ENC-${encounterA.slice(0, 8)}`, encounterB, facilityB, patientB, `LRC-ENC-${encounterB.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.lab_test_catalog(id,organization_id,code,name,specimen_type,active)
          VALUES($1,$2,$3,'Synthetic non-clinical correction test','Synthetic specimen',true),
                ($4,$5,$6,'Synthetic non-clinical correction test B','Synthetic specimen',true)
        `, [testA, organizationA, `LRC-TEST-${testA.slice(0, 8)}`, testB, organizationB, `LRC-TEST-${testB.slice(0, 8)}`]);

        async function createFinalResult({ organizationId, facilityId, patientId, encounterId, testId }) {
          const requestId = id();
          const orderId = id();
          const orderItemId = id();
          const resultId = id();
          await client.query(`
            INSERT INTO hms.service_requests(id,facility_id,patient_id,encounter_id,request_number,request_type,service_name,status,intent)
            VALUES($1,$2,$3,$4,$5,'laboratory','Synthetic non-clinical correction test','active','order')
          `, [requestId, facilityId, patientId, encounterId, `LRC-SR-${requestId.slice(0, 8)}`]);
          await client.query(`
            INSERT INTO hms.lab_orders(id,service_request_id,patient_id,encounter_id,test_id,status,specimen_required)
            VALUES($1,$2,$3,$4,$5,'completed',false)
          `, [orderId, requestId, patientId, encounterId, testId]);
          await client.query(`
            INSERT INTO hms.lab_order_items(id,lab_order_id,test_id,test_code_snapshot,test_name_snapshot,status)
            VALUES($1,$2,$3,$4,'Synthetic non-clinical correction test','completed')
          `, [orderItemId, orderId, testId, `LRC-CODE-${orderItemId.slice(0, 8)}`]);
          await client.query(`
            INSERT INTO hms.lab_results(
              id,lab_order_id,patient_id,encounter_id,result_status,result_text,conclusion,
              verified_at,lab_order_item_id,version_number
            ) VALUES($1,$2,$3,$4,'final','Original synthetic result','Original synthetic conclusion',now(),$5,1)
          `, [resultId, orderId, patientId, encounterId, orderItemId]);
          await client.query(`
            INSERT INTO hms.lab_result_items(lab_result_id,analyte_code,analyte_name,value_numeric,unit,sort_order)
            VALUES($1,'SYN-A','Synthetic analyte',12.5,'units',0)
          `, [resultId]);
          return { resultId, orderId, orderItemId, patientId, encounterId, organizationId };
        }

        const successfulFixture = await createFinalResult({ organizationId: organizationA, facilityId: facilityA, patientId: patientA, encounterId: encounterA, testId: testA });
        const deniedFixture = await createFinalResult({ organizationId: organizationA, facilityId: facilityA, patientId: patientA, encounterId: encounterA, testId: testA });
        const foreignFixture = await createFinalResult({ organizationId: organizationB, facilityId: facilityB, patientId: patientB, encounterId: encounterB, testId: testB });
        const resultIds = [successfulFixture.resultId, deniedFixture.resultId, foreignFixture.resultId];

        async function snapshot() {
          const results = await client.query(
            'SELECT to_jsonb(r) AS row FROM hms.lab_results r WHERE r.id=ANY($1::uuid[]) ORDER BY r.id',
            [resultIds],
          );
          const items = await client.query(`
            SELECT to_jsonb(i) AS row FROM hms.lab_result_items i
            JOIN hms.lab_results r ON r.id=i.lab_result_id
            WHERE r.id=ANY($1::uuid[]) ORDER BY i.id
          `, [resultIds]);
          const versions = await client.query(`
            SELECT to_jsonb(v) AS row FROM hms.lab_result_versions v
            WHERE v.lab_result_id=ANY($1::uuid[]) ORDER BY v.lab_result_id,v.version_number
          `, [resultIds]);
          const audits = await client.query(`
            SELECT to_jsonb(a) AS row FROM hms.audit_logs a
            WHERE a.organization_id=ANY($1::uuid[]) ORDER BY a.id
          `, [[organizationA, organizationB]]);
          return {
            results: results.rows.map(({ row }) => row),
            items: items.rows.map(({ row }) => row),
            versions: versions.rows.map(({ row }) => row),
            audits: audits.rows.map(({ row }) => row),
          };
        }

        async function correct(fixture, authUserId, body) {
          return readResponse(await callRoute(resultActionRoute, {
            url: `/api/v1/lab-results/${fixture.resultId}/correct`,
            authUserId,
            body,
            params: { labResultId: fixture.resultId, action: 'correct' },
          }));
        }

        const correctionBody = {
          reason: 'Corrected a synthetic transcription error',
          resultText: 'Corrected synthetic result',
          conclusion: 'Corrected synthetic conclusion',
          items: [{ analyteCode: 'SYN-A', analyteName: 'Synthetic analyte', valueNumeric: 11.8, unit: 'units', sortOrder: 0 }],
        };
        const success = await correct(successfulFixture, correctionActor.authUserId, correctionBody);
        assert.equal(success.status, 200);
        assert.equal(success.body.success, true);
        assert.equal(success.body.data.id, successfulFixture.resultId);
        assert.equal(success.body.data.result_status, 'corrected');
        assert.equal(Number(success.body.data.version_number), 2);
        assert.equal(success.body.data.correction_reason, correctionBody.reason);
        assert.equal(success.body.data.corrected_by_staff_id, correctionActor.staffId);
        assert.ok(success.body.data.corrected_at);

        const current = await client.query(`
          SELECT id,lab_order_id,lab_order_item_id,patient_id,encounter_id,result_status,version_number,
                 result_text,conclusion,correction_reason,corrected_by_staff_id,corrected_at
          FROM hms.lab_results WHERE id=$1
        `, [successfulFixture.resultId]);
        assert.equal(current.rowCount, 1);
        assert.deepEqual({
          id: current.rows[0].id,
          lab_order_id: current.rows[0].lab_order_id,
          lab_order_item_id: current.rows[0].lab_order_item_id,
          patient_id: current.rows[0].patient_id,
          encounter_id: current.rows[0].encounter_id,
          result_status: current.rows[0].result_status,
          version_number: Number(current.rows[0].version_number),
          result_text: current.rows[0].result_text,
          conclusion: current.rows[0].conclusion,
          correction_reason: current.rows[0].correction_reason,
          corrected_by_staff_id: current.rows[0].corrected_by_staff_id,
          has_corrected_at: Boolean(current.rows[0].corrected_at),
        }, {
          id: successfulFixture.resultId,
          lab_order_id: successfulFixture.orderId,
          lab_order_item_id: successfulFixture.orderItemId,
          patient_id: successfulFixture.patientId,
          encounter_id: successfulFixture.encounterId,
          result_status: 'corrected',
          version_number: 2,
          result_text: correctionBody.resultText,
          conclusion: correctionBody.conclusion,
          correction_reason: correctionBody.reason,
          corrected_by_staff_id: correctionActor.staffId,
          has_corrected_at: true,
        });

        const currentItems = await client.query(`
          SELECT analyte_code,analyte_name,value_numeric::text AS value_numeric,unit,sort_order
          FROM hms.lab_result_items WHERE lab_result_id=$1 ORDER BY sort_order,id
        `, [successfulFixture.resultId]);
        assert.deepEqual(currentItems.rows, [{ analyte_code: 'SYN-A', analyte_name: 'Synthetic analyte', value_numeric: '11.8', unit: 'units', sort_order: 0 }]);

        const versions = await client.query(`
          SELECT lab_result_id,version_number,snapshot,correction_reason,actor_staff_id,created_at
          FROM hms.lab_result_versions WHERE lab_result_id=$1 ORDER BY version_number
        `, [successfulFixture.resultId]);
        assert.equal(versions.rowCount, 1);
        assert.equal(versions.rows[0].lab_result_id, successfulFixture.resultId);
        assert.equal(Number(versions.rows[0].version_number), 1);
        assert.equal(versions.rows[0].correction_reason, correctionBody.reason);
        assert.equal(versions.rows[0].actor_staff_id, correctionActor.staffId);
        assert.ok(versions.rows[0].created_at);
        assert.equal(versions.rows[0].snapshot.originalStatus, 'final');
        assert.equal(Number(versions.rows[0].snapshot.versionNumber), 1);
        assert.equal(versions.rows[0].snapshot.result.result_text, 'Original synthetic result');
        assert.equal(versions.rows[0].snapshot.result.conclusion, 'Original synthetic conclusion');
        assert.equal(versions.rows[0].snapshot.result.lab_order_id, successfulFixture.orderId);
        assert.equal(versions.rows[0].snapshot.result.patient_id, patientA);
        assert.equal(versions.rows[0].snapshot.result.encounter_id, encounterA);
        assert.equal(versions.rows[0].snapshot.items.length, 1);
        assert.equal(versions.rows[0].snapshot.items[0].analyte_code, 'SYN-A');
        assert.equal(versions.rows[0].snapshot.items[0].analyte_name, 'Synthetic analyte');
        assert.equal(Number(versions.rows[0].snapshot.items[0].value_numeric), 12.5);

        const audit = await client.query(`
          SELECT organization_id,user_id,patient_id,encounter_id,action,entity_type,entity_id,old_values,new_values,reason
          FROM hms.audit_logs WHERE entity_id=$1 AND action='lab_result.corrected'
        `, [successfulFixture.resultId]);
        assert.equal(audit.rowCount, 1);
        assert.deepEqual(audit.rows[0], {
          organization_id: organizationA,
          user_id: correctionActor.appUserId,
          patient_id: patientA,
          encounter_id: encounterA,
          action: 'lab_result.corrected',
          entity_type: 'lab_result',
          entity_id: successfulFixture.resultId,
          old_values: versions.rows[0].snapshot,
          new_values: {
            resultStatus: 'corrected', versionNumber: 2,
            resultText: correctionBody.resultText,
            conclusion: correctionBody.conclusion,
            items: correctionBody.items,
          },
          reason: correctionBody.reason,
        });

        const missingPermissionBefore = await snapshot();
        const denied = await correct(deniedFixture, deniedActor.authUserId, correctionBody);
        assert.equal(denied.status, 403);
        assert.equal(denied.body.success, false);
        assert.equal(denied.body.error.code, 'ForbiddenError');
        assert.ok(denied.body.error.message.includes(`Required permission: '${permission}'.`));
        assert.deepEqual(await snapshot(), missingPermissionBefore, 'missing permission must preserve all synthetic result, analyte, version and audit rows');

        const crossOrganizationBefore = await snapshot();
        const crossOrganization = await correct(foreignFixture, correctionActor.authUserId, correctionBody);
        assert.equal(crossOrganization.status, 404);
        assert.equal(crossOrganization.body.success, false);
        assert.equal(crossOrganization.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), crossOrganizationBefore, 'organization-scoped lookup must preserve all result, analyte, version and audit rows on foreign access');

      } finally {
        await pool?.end().catch(() => {});
        if (previousPool === undefined) delete globalForDatabase.pgPool;
        else globalForDatabase.pgPool = previousPool;
      }
    } });
    assert.equal(replay.cleaned, true, 'the run-owned disposable database must be removed');
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
