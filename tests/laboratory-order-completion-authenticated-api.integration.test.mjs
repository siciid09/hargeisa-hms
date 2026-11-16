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
const completionPermission = 'lab_orders.complete';
const signingKeyId = 'laboratory-order-completion-local-integration-key';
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

async function invokeComplete(route, labOrderId, authUserId) {
  const token = await signedToken(authUserId);
  const request = new Request(`http://127.0.0.1/api/v1/lab-orders/${labOrderId}/complete`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  return route.POST(request, { params: Promise.resolve({ labOrderId, action: 'complete' }) });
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
    [appUserId, authUserId, `lca-${appUserId.slice(0, 8)}`],
  );
  await client.query(`
    INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
    VALUES($1,$2,$3,$4,'Synthetic','Laboratory Actor','active')
  `, [staffId, organizationId, appUserId, `LCA-${staffId.slice(0, 8)}`]);
  await client.query(`
    INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
    VALUES($1,$2,$3,$4,true,false)
  `, [roleId, organizationId, `lca-role-${roleId.slice(0, 8)}`, `Synthetic Completion Role ${roleId.slice(0, 8)}`]);
  if (grants.length) {
    const insertedGrants = await client.query(`
      INSERT INTO hms.role_permissions(role_id,permission_id)
      SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])
    `, [roleId, grants]);
    assert.equal(insertedGrants.rowCount, grants.length, 'clean-install replay must register each explicitly granted permission');
  }
  await client.query(`
    INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
    VALUES($1,$2,true,NULL,NULL)
  `, [appUserId, roleId]);
  return { authUserId, appUserId, staffId };
}

test('Laboratory order completion API enforces JWT/RBAC and organization scope', {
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

      const completionCatalog = await client.query(
        'SELECT code,name,module,description FROM hms.permissions WHERE code=$1',
        [completionPermission],
      );
      assert.equal(completionCatalog.rowCount, 1, 'clean-install replay must register lab_orders.complete before synthetic grants');
      assert.deepEqual(completionCatalog.rows[0], {
        code: 'lab_orders.complete',
        name: 'Complete Laboratory Orders',
        module: 'laboratory',
        description: 'Complete an in-progress laboratory order after every active test has a final verified result and required processed specimen.',
      });

      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const route = await import('../src/app/api/v1/lab-orders/[labOrderId]/[action]/route.ts');
        const labOrders = await import('../src/modules/lab-orders/lab-order.service.ts');
        const labOrderItems = await import('../src/modules/lab-orders/lab-order-item.service.ts');
        const specimens = await import('../src/modules/specimens/specimen.service.ts');
        const labResults = await import('../src/modules/lab-results/lab-result.service.ts');
        const workflow = await import('../src/modules/laboratory-workflow/workflow.service.ts');

        const organizationA = id();
        const organizationB = id();
        const facilityA = id();
        const facilityB = id();
        await client.query('INSERT INTO hms.organizations(id,name,timezone) VALUES($1,$2,$3),($4,$5,$6)', [
          organizationA, `Synthetic Lab Completion A ${organizationA}`, 'UTC',
          organizationB, `Synthetic Lab Completion B ${organizationB}`, 'UTC',
        ]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES
            ($1,$2,$3,'Synthetic laboratory facility A',true),
            ($4,$5,$6,'Synthetic laboratory facility B',true)
        `, [facilityA, organizationA, `LCA-${facilityA.slice(0, 8)}`, facilityB, organizationB, `LCA-${facilityB.slice(0, 8)}`]);

        const creatorA = await createIdentity(client, { organizationId: organizationA, grants: [] });
        const completerA = await createIdentity(client, { organizationId: organizationA, grants: [completionPermission] });
        const deniedA = await createIdentity(client, { organizationId: organizationA, grants: [] });
        const completerB = await createIdentity(client, { organizationId: organizationB, grants: [completionPermission] });

        async function createReadyOrder(suffix) {
          const patientId = id();
          const encounterId = id();
          const testId = id();
          const requestId = id();
          await client.query(`
            INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,status,metadata)
            VALUES($1,$2,$3,'Synthetic Laboratory Patient','active','{}'::jsonb)
          `, [patientId, organizationA, `LCA-MRN-${patientId.slice(0, 8)}`]);
          await client.query(`
            INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
            VALUES($1,$2,$3,$4,'outpatient','in_progress','{}'::jsonb)
          `, [encounterId, facilityA, patientId, `LCA-ENC-${encounterId.slice(0, 8)}`]);
          await client.query(`
            INSERT INTO hms.lab_test_catalog(id,organization_id,code,name,specimen_type,active)
            VALUES($1,$2,$3,'Synthetic CBC','Whole blood',true)
          `, [testId, organizationA, `LCA-CBC-${testId.slice(0, 8)}`]);
          await client.query(`
            INSERT INTO hms.service_requests(
              id,facility_id,patient_id,encounter_id,request_number,request_type,service_name,status,intent
            ) VALUES($1,$2,$3,$4,$5,'laboratory','Synthetic CBC','active','order')
          `, [requestId, facilityA, patientId, encounterId, `LCA-SR-${requestId.slice(0, 8)}`]);

          const order = await labOrders.createLabOrderService(organizationA, {
            serviceRequestId: requestId,
            patientId,
            encounterId,
            testId,
            specimenRequired: true,
          }, creatorA.authUserId);
          assert.equal(order.status, 'draft');
          const orderScope = { organizationId: organizationA, authUserId: creatorA.authUserId, id: order.id };
          await workflow.transitionOrder(orderScope, 'submitted');
          await workflow.transitionOrder(orderScope, 'in_progress');
          const items = await labOrderItems.getLabOrderItems(organizationA, order.id);
          assert.equal(items.length, 1);

          const specimen = await specimens.createSpecimenService(organizationA, {
            patientId,
            encounterId,
            labOrderId: order.id,
            accessionNumber: `LCA-${suffix}-${id().slice(0, 8)}`,
            specimenType: 'Whole blood',
          });
          const specimenScope = { ...orderScope, id: specimen.id };
          await workflow.transitionSpecimen(specimenScope, 'collected');
          await workflow.transitionSpecimen(specimenScope, 'received');
          await workflow.transitionSpecimen(specimenScope, 'processing');
          const processedSpecimen = await workflow.transitionSpecimen(specimenScope, 'processed');
          assert.equal(processedSpecimen.status, 'processed');

          const result = await labResults.createLabResultService(organizationA, creatorA.authUserId, {
            labOrderId: order.id,
            labOrderItemId: items[0].id,
            specimenId: specimen.id,
            patientId,
            encounterId,
            resultText: `Synthetic non-clinical ${suffix} result`,
          });
          const resultScope = { ...orderScope, id: result.id };
          await workflow.releaseResult(resultScope, 'preliminary');
          const finalResult = await workflow.releaseResult(resultScope, 'final');
          assert.equal(finalResult.result_status, 'final');
          assert.equal(finalResult.verified_by_staff_id, creatorA.staffId);
          assert.ok(finalResult.verified_at);
          return { orderId: order.id, itemId: items[0].id, specimenId: specimen.id, resultId: result.id };
        }

        const authorizedFixture = await createReadyOrder('authorized');
        const missingPermissionFixture = await createReadyOrder('denied');
        const crossOrganizationFixture = await createReadyOrder('cross-org');

        async function snapshot(fixture) {
          const entityIds = [fixture.orderId, fixture.itemId, fixture.specimenId, fixture.resultId];
          const result = await client.query(`
            SELECT lo.status AS order_status, lo.completed_at,
                   COALESCE((
                     SELECT jsonb_agg(jsonb_build_object('id',oi.id,'status',oi.status,'updated_at',oi.updated_at) ORDER BY oi.id)
                     FROM hms.lab_order_items oi WHERE oi.lab_order_id=lo.id
                   ), '[]'::jsonb) AS items,
                   COALESCE((
                     SELECT jsonb_agg(jsonb_build_object(
                       'action',a.action,'entity_id',a.entity_id,'user_id',a.user_id,
                       'old_status',a.old_values->>'status','new_status',a.new_values->>'status'
                     ) ORDER BY a.occurred_at,a.id)
                     FROM hms.audit_logs a
                     WHERE a.organization_id=$2 AND a.entity_id=ANY($3::uuid[])
                   ), '[]'::jsonb) AS audit_events
            FROM hms.lab_orders lo
            WHERE lo.id=$1
          `, [fixture.orderId, organizationA, entityIds]);
          assert.equal(result.rowCount, 1);
          return result.rows[0];
        }

        const completedResponse = await readResponse(await invokeComplete(route, authorizedFixture.orderId, completerA.authUserId));
        assert.equal(completedResponse.status, 200);
        assert.equal(completedResponse.body.success, true);
        assert.equal(completedResponse.body.data.status, 'completed');
        const completedState = await snapshot(authorizedFixture);
        assert.equal(completedState.order_status, 'completed');
        assert.ok(completedState.completed_at);
        assert.deepEqual(completedState.items.map((item) => item.status), ['completed']);
        const completionEvents = completedState.audit_events.filter((event) => event.action === 'lab_order.completed');
        assert.deepEqual(completionEvents, [{
          action: 'lab_order.completed',
          entity_id: authorizedFixture.orderId,
          user_id: completerA.appUserId,
          old_status: 'in_progress',
          new_status: 'completed',
        }]);

        const beforeDenied = await snapshot(missingPermissionFixture);
        const deniedResponse = await readResponse(await invokeComplete(route, missingPermissionFixture.orderId, deniedA.authUserId));
        assert.equal(deniedResponse.status, 403);
        assert.equal(deniedResponse.body.success, false);
        assert.equal(deniedResponse.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(missingPermissionFixture), beforeDenied, 'missing completion permission must not alter order, items, timestamps, or audit history');

        const beforeCrossOrganization = await snapshot(crossOrganizationFixture);
        const crossOrganizationResponse = await readResponse(await invokeComplete(route, crossOrganizationFixture.orderId, completerB.authUserId));
        assert.equal(crossOrganizationResponse.status, 404);
        assert.equal(crossOrganizationResponse.body.success, false);
        assert.equal(crossOrganizationResponse.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(crossOrganizationFixture), beforeCrossOrganization, 'Organization B cannot complete or mutate an Organization A order');

        return {
          completionStatus: completedResponse.status,
          deniedStatus: deniedResponse.status,
          crossOrganizationStatus: crossOrganizationResponse.status,
          completionAuditCount: completionEvents.length,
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
    assert.equal(replay.result.completionStatus, 200);
    assert.equal(replay.result.deniedStatus, 403);
    assert.equal(replay.result.crossOrganizationStatus, 404);
    assert.equal(replay.result.completionAuditCount, 1);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
