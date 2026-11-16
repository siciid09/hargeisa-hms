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
const requiredPermissions = [
  'lab_orders.create',
  'lab_orders.submit',
  'lab_orders.update',
  'lab_orders.complete',
  'specimens.create',
  'specimens.update',
  'specimens.process',
  'lab_results.create',
  'lab_results.update',
  'lab_results.verify',
];
const permissionMetadata = [
  { code: 'lab_orders.complete', name: 'Complete Laboratory Orders', module: 'laboratory', description: 'Complete an in-progress laboratory order after every active test has a final verified result and required processed specimen.' },
  { code: 'lab_orders.create', name: 'Create Laboratory Orders', module: 'laboratory', description: 'Synthetic clean-install migration prerequisite' },
  { code: 'lab_orders.submit', name: 'Submit Laboratory Orders', module: 'laboratory', description: 'Submit a draft laboratory order' },
  { code: 'lab_orders.update', name: 'Update Laboratory Orders', module: 'laboratory', description: 'Update laboratory orders' },
  { code: 'lab_results.create', name: 'Create Laboratory Results', module: 'laboratory', description: 'Create laboratory results' },
  { code: 'lab_results.update', name: 'Update Laboratory Results', module: 'laboratory', description: 'Update laboratory results' },
  { code: 'lab_results.verify', name: 'Verify Laboratory Results', module: 'laboratory', description: 'Verify and finalize preliminary results' },
  { code: 'specimens.create', name: 'Create Specimens', module: 'laboratory', description: 'Create laboratory specimen records' },
  { code: 'specimens.process', name: 'Process Specimens', module: 'laboratory', description: 'Move a received specimen through processing' },
  { code: 'specimens.update', name: 'Update Specimens', module: 'laboratory', description: 'Update laboratory specimen records' },
];
const signingKeyId = 'laboratory-order-to-result-local-integration-key';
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

async function callRoute(route, { url, authUserId, body, params }) {
  const token = await signedToken(authUserId);
  const request = new Request(`http://127.0.0.1${url}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return route.POST(request, { params: Promise.resolve(params ?? {}) });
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
    [appUserId, authUserId, `ltr-${appUserId.slice(0, 8)}`],
  );
  await client.query(`
    INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
    VALUES($1,$2,$3,$4,'Synthetic','Laboratory Actor','active')
  `, [staffId, organizationId, appUserId, `LTR-${staffId.slice(0, 8)}`]);
  await client.query(`
    INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
    VALUES($1,$2,$3,$4,true,false)
  `, [roleId, organizationId, `ltr-role-${roleId.slice(0, 8)}`, `Synthetic Laboratory Role ${roleId.slice(0, 8)}`]);
  if (grants.length) {
    const insertedGrants = await client.query(`
      INSERT INTO hms.role_permissions(role_id,permission_id)
      SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])
    `, [roleId, grants]);
    assert.equal(insertedGrants.rowCount, grants.length, 'clean-install replay must register each synthetic role permission');
  }
  await client.query(`
    INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
    VALUES($1,$2,true,NULL,NULL)
  `, [appUserId, roleId]);
  return { authUserId, appUserId, staffId };
}

test('authenticated Laboratory API creates, processes, verifies, and completes an order', {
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
        'SELECT code,name,module,description FROM hms.permissions WHERE code=ANY($1::text[]) ORDER BY code',
        [requiredPermissions],
      );
      assert.deepEqual(catalog.rows, permissionMetadata, 'clean-install replay must register exact Laboratory catalog records');

      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const orderRoute = await import('../src/app/api/v1/lab-orders/route.ts');
        const orderActionRoute = await import('../src/app/api/v1/lab-orders/[labOrderId]/[action]/route.ts');
        const specimenRoute = await import('../src/app/api/v1/specimens/route.ts');
        const specimenActionRoute = await import('../src/app/api/v1/specimens/[specimenId]/[action]/route.ts');
        const resultRoute = await import('../src/app/api/v1/lab-results/route.ts');
        const resultActionRoute = await import('../src/app/api/v1/lab-results/[labResultId]/[action]/route.ts');

        const organizationA = id();
        const organizationB = id();
        const facilityA = id();
        const facilityB = id();
        await client.query('INSERT INTO hms.organizations(id,name,timezone) VALUES($1,$2,$3),($4,$5,$6)', [
          organizationA, `Synthetic Laboratory Lifecycle A ${organizationA}`, 'UTC',
          organizationB, `Synthetic Laboratory Lifecycle B ${organizationB}`, 'UTC',
        ]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES
            ($1,$2,$3,'Synthetic laboratory facility A',true),
            ($4,$5,$6,'Synthetic laboratory facility B',true)
        `, [facilityA, organizationA, `LTL-${facilityA.slice(0, 8)}`, facilityB, organizationB, `LTL-${facilityB.slice(0, 8)}`]);

        const lifecycleActor = await createIdentity(client, { organizationId: organizationA, grants: requiredPermissions });
        const deniedActors = new Map();
        for (const permission of requiredPermissions) {
          deniedActors.set(permission, await createIdentity(client, { organizationId: organizationA, grants: requiredPermissions.filter((grant) => grant !== permission) }));
        }
        const organizationBActor = await createIdentity(client, { organizationId: organizationB, grants: requiredPermissions });

        const patientA = id();
        const patientB = id();
        const encounterA = id();
        const testId = id();
        const serviceRequestId = id();
        const deniedCreateServiceRequestId = id();
        await client.query(`
          INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,status,metadata)
          VALUES($1,$2,$3,'Synthetic Laboratory Patient A','active','{}'::jsonb),
                ($4,$5,$6,'Synthetic Laboratory Patient B','active','{}'::jsonb)
        `, [patientA, organizationA, `LTL-MRN-${patientA.slice(0, 8)}`, patientB, organizationB, `LTL-MRN-${patientB.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
          VALUES($1,$2,$3,$4,'outpatient','in_progress','{}'::jsonb)
        `, [encounterA, facilityA, patientA, `LTL-ENC-${encounterA.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.lab_test_catalog(id,organization_id,code,name,specimen_type,active)
          VALUES($1,$2,$3,'Synthetic non-clinical test','Whole blood',true)
        `, [testId, organizationA, `LTL-TEST-${testId.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.service_requests(
            id,facility_id,patient_id,encounter_id,request_number,request_type,service_name,status,intent
          ) VALUES
            ($1,$2,$3,$4,$5,'laboratory','Synthetic non-clinical test','active','order'),
            ($6,$2,$3,$4,$7,'laboratory','Synthetic non-clinical test','active','order')
        `, [serviceRequestId, facilityA, patientA, encounterA, `LTL-SR-${serviceRequestId.slice(0, 8)}`,
          deniedCreateServiceRequestId, `LTL-SR-${deniedCreateServiceRequestId.slice(0, 8)}`]);

        const fixture = { patientA, patientB, organizationA, organizationB };
        async function snapshot() {
          const patients = await client.query('SELECT to_jsonb(t) AS row FROM hms.patients t WHERE t.id=ANY($1::uuid[]) ORDER BY t.id', [[patientA, patientB]]);
          const encounters = await client.query('SELECT to_jsonb(t) AS row FROM hms.encounters t WHERE t.patient_id=ANY($1::uuid[]) ORDER BY t.id', [[patientA, patientB]]);
          const requests = await client.query('SELECT to_jsonb(t) AS row FROM hms.service_requests t WHERE t.patient_id=ANY($1::uuid[]) ORDER BY t.id', [[patientA, patientB]]);
          const orders = await client.query('SELECT to_jsonb(t) AS row FROM hms.lab_orders t WHERE t.patient_id=ANY($1::uuid[]) ORDER BY t.id', [[patientA, patientB]]);
          const items = await client.query(`
            SELECT to_jsonb(t) AS row FROM hms.lab_order_items t
            JOIN hms.lab_orders o ON o.id=t.lab_order_id WHERE o.patient_id=ANY($1::uuid[]) ORDER BY t.id
          `, [[patientA, patientB]]);
          const specimens = await client.query('SELECT to_jsonb(t) AS row FROM hms.specimens t WHERE t.patient_id=ANY($1::uuid[]) ORDER BY t.id', [[patientA, patientB]]);
          const results = await client.query('SELECT to_jsonb(t) AS row FROM hms.lab_results t WHERE t.patient_id=ANY($1::uuid[]) ORDER BY t.id', [[patientA, patientB]]);
          const resultItems = await client.query(`
            SELECT to_jsonb(t) AS row FROM hms.lab_result_items t
            JOIN hms.lab_results r ON r.id=t.lab_result_id WHERE r.patient_id=ANY($1::uuid[]) ORDER BY t.id
          `, [[patientA, patientB]]);
          const audits = await client.query(`
            SELECT to_jsonb(t) AS row FROM hms.audit_logs t
            WHERE t.organization_id=ANY($1::uuid[]) ORDER BY t.id
          `, [[organizationA, organizationB]]);
          return {
            patients: patients.rows.map((row) => row.row),
            encounters: encounters.rows.map((row) => row.row),
            serviceRequests: requests.rows.map((row) => row.row),
            orders: orders.rows.map((row) => row.row),
            orderItems: items.rows.map((row) => row.row),
            specimens: specimens.rows.map((row) => row.row),
            results: results.rows.map((row) => row.row),
            resultItems: resultItems.rows.map((row) => row.row),
            audits: audits.rows.map((row) => row.row),
          };
        }

        const orderPayload = { serviceRequestId, patientId: patientA, encounterId: encounterA, testId, specimenRequired: true };
        const deniedOrderPayload = { ...orderPayload, serviceRequestId: deniedCreateServiceRequestId };
        async function assertMissingPermission({ label, route, url, body = {}, params = {}, permission }) {
          const before = await snapshot();
          const denied = await readResponse(await callRoute(route, {
            url, authUserId: deniedActors.get(permission).authUserId, body, params,
          }));
          assert.equal(denied.status, 403, `${label} must be denied when ${permission} is missing`);
          assert.equal(denied.body.success, false);
          assert.equal(denied.body.error.code, 'ForbiddenError');
          assert.ok(denied.body.error.message.includes(`Required permission: '${permission}'.`));
          assert.deepEqual(await snapshot(), before, `${label} permission denial must preserve synthetic rows and audit history`);
        }

        await assertMissingPermission({
          label: 'laboratory order creation', route: orderRoute, url: '/api/v1/lab-orders',
          body: deniedOrderPayload, permission: 'lab_orders.create',
        });
        const createdOrder = await readResponse(await callRoute(orderRoute, {
          url: '/api/v1/lab-orders', authUserId: lifecycleActor.authUserId, body: orderPayload,
        }));
        assert.equal(createdOrder.status, 201);
        assert.equal(createdOrder.body.success, true);
        assert.equal(createdOrder.body.data.status, 'draft');
        const labOrderId = createdOrder.body.data.id;
        assert.ok(labOrderId);

        const orderIdQuery = await client.query('SELECT id FROM hms.lab_order_items WHERE lab_order_id=$1 ORDER BY id', [labOrderId]);
        assert.equal(orderIdQuery.rowCount, 1, 'the selected test creates one eligible order item');
        const labOrderItemId = orderIdQuery.rows[0].id;

        async function action(route, entity, recordId, name, authUserId, body = {}) {
          const params = entity === 'orders' ? { labOrderId: recordId, action: name }
            : entity === 'specimens' ? { specimenId: recordId, action: name }
              : { labResultId: recordId, action: name };
          return readResponse(await callRoute(route, {
            url: `/api/v1/${entity === 'orders' ? 'lab-orders' : entity === 'specimens' ? 'specimens' : 'lab-results'}/${recordId}/${name}`,
            authUserId, body, params,
          }));
        }

        await assertMissingPermission({
          label: 'laboratory order submission', route: orderActionRoute, url: `/api/v1/lab-orders/${labOrderId}/submit`,
          params: { labOrderId, action: 'submit' }, permission: 'lab_orders.submit',
        });
        const submittedOrder = await action(orderActionRoute, 'orders', labOrderId, 'submit', lifecycleActor.authUserId);
        assert.equal(submittedOrder.status, 200);
        assert.equal(submittedOrder.body.data.status, 'submitted');
        await assertMissingPermission({
          label: 'laboratory order start', route: orderActionRoute, url: `/api/v1/lab-orders/${labOrderId}/start`,
          params: { labOrderId, action: 'start' }, permission: 'lab_orders.update',
        });
        const startedOrder = await action(orderActionRoute, 'orders', labOrderId, 'start', lifecycleActor.authUserId);
        assert.equal(startedOrder.status, 200);
        assert.equal(startedOrder.body.data.status, 'in_progress');

        const earlyCompletionBefore = await snapshot();
        const earlyCompletion = await action(orderActionRoute, 'orders', labOrderId, 'complete', lifecycleActor.authUserId);
        assert.equal(earlyCompletion.status, 409, 'an order without processed specimen and final result is not ready to complete');
        assert.equal(earlyCompletion.body.success, false);
        assert.deepEqual(await snapshot(), earlyCompletionBefore, 'premature completion must not change lifecycle or audit state');

        const accessionNumber = `LTL-ACC-${id().slice(0, 12)}`;
        await assertMissingPermission({
          label: 'specimen creation', route: specimenRoute, url: '/api/v1/specimens',
          body: { patientId: patientA, encounterId: encounterA, labOrderId, accessionNumber: `LTL-DENY-${id().slice(0, 8)}`, specimenType: 'Whole blood' },
          permission: 'specimens.create',
        });
        const createdSpecimen = await readResponse(await callRoute(specimenRoute, {
          url: '/api/v1/specimens', authUserId: lifecycleActor.authUserId,
          body: { patientId: patientA, encounterId: encounterA, labOrderId, accessionNumber, specimenType: 'Whole blood' },
        }));
        assert.equal(createdSpecimen.status, 201);
        assert.equal(createdSpecimen.body.success, true);
        assert.equal(createdSpecimen.body.data.status, 'pending');
        const specimenId = createdSpecimen.body.data.id;
        assert.ok(specimenId);

        await assertMissingPermission({
          label: 'specimen collection', route: specimenActionRoute, url: `/api/v1/specimens/${specimenId}/collect`,
          params: { specimenId, action: 'collect' }, permission: 'specimens.update',
        });
        const collected = await action(specimenActionRoute, 'specimens', specimenId, 'collect', lifecycleActor.authUserId);
        assert.equal(collected.status, 200);
        assert.equal(collected.body.data.status, 'collected');
        const received = await action(specimenActionRoute, 'specimens', specimenId, 'receive', lifecycleActor.authUserId);
        assert.equal(received.status, 200);
        assert.equal(received.body.data.status, 'received');
        await assertMissingPermission({
          label: 'specimen processing', route: specimenActionRoute, url: `/api/v1/specimens/${specimenId}/process`,
          params: { specimenId, action: 'process' }, permission: 'specimens.process',
        });
        for (const [transition, expected] of [['process', 'processing'], ['complete', 'processed']]) {
          const changed = await action(specimenActionRoute, 'specimens', specimenId, transition, lifecycleActor.authUserId);
          assert.equal(changed.status, 200, `specimen ${transition} succeeds`);
          assert.equal(changed.body.data.status, expected);
        }

        const resultPayload = {
          labOrderId, labOrderItemId, specimenId, patientId: patientA, encounterId: encounterA,
          resultText: 'Synthetic non-clinical result',
        };
        await assertMissingPermission({
          label: 'laboratory result creation', route: resultRoute, url: '/api/v1/lab-results',
          body: resultPayload, permission: 'lab_results.create',
        });
        const createdResult = await readResponse(await callRoute(resultRoute, {
          url: '/api/v1/lab-results', authUserId: lifecycleActor.authUserId,
          body: resultPayload,
        }));
        assert.equal(createdResult.status, 201);
        assert.equal(createdResult.body.success, true);
        assert.equal(createdResult.body.data.resultStatus, 'draft');
        assert.equal(createdResult.body.data.criticalResult, false);
        const labResultId = createdResult.body.data.id;
        assert.ok(labResultId);

        await assertMissingPermission({
          label: 'preliminary result release', route: resultActionRoute, url: `/api/v1/lab-results/${labResultId}/preliminary`,
          params: { labResultId, action: 'preliminary' }, permission: 'lab_results.update',
        });
        const preliminaryResult = await action(resultActionRoute, 'results', labResultId, 'preliminary', lifecycleActor.authUserId);
        assert.equal(preliminaryResult.status, 200);
        assert.equal(preliminaryResult.body.data.result_status, 'preliminary');
        await assertMissingPermission({
          label: 'result verification', route: resultActionRoute, url: `/api/v1/lab-results/${labResultId}/verify`,
          params: { labResultId, action: 'verify' }, permission: 'lab_results.verify',
        });
        const finalResult = await action(resultActionRoute, 'results', labResultId, 'verify', lifecycleActor.authUserId);
        assert.equal(finalResult.status, 200);
        assert.equal(finalResult.body.data.result_status, 'final');
        await assertMissingPermission({
          label: 'laboratory order completion', route: orderActionRoute, url: `/api/v1/lab-orders/${labOrderId}/complete`,
          params: { labOrderId, action: 'complete' }, permission: 'lab_orders.complete',
        });
        const completedOrder = await action(orderActionRoute, 'orders', labOrderId, 'complete', lifecycleActor.authUserId);
        assert.equal(completedOrder.status, 200);
        assert.equal(completedOrder.body.data.status, 'completed');

        const persisted = await client.query(`
          SELECT p.organization_id,o.service_request_id,o.patient_id,o.encounter_id,o.status,o.submitted_at,o.completed_at,
            i.id AS item_id,i.status AS item_status,i.test_id,
            s.id AS specimen_id,s.status AS specimen_status,s.patient_id AS specimen_patient_id,s.encounter_id AS specimen_encounter_id,
            s.lab_order_id AS specimen_order_id,s.specimen_type,s.collected_by_staff_id,s.received_by_staff_id,
            s.processing_by_staff_id,s.processed_by_staff_id,s.collected_at,s.received_at,s.processing_at,s.processed_at,
            r.id AS result_id,r.result_status,r.result_text,r.critical_result,r.verified_by_staff_id,r.verified_at,
            r.patient_id AS result_patient_id,r.encounter_id AS result_encounter_id,r.specimen_id AS result_specimen_id,
            r.lab_order_item_id,r.lab_order_id AS result_order_id
          FROM hms.lab_orders o
          JOIN hms.patients p ON p.id=o.patient_id
          JOIN hms.lab_order_items i ON i.lab_order_id=o.id
          JOIN hms.specimens s ON s.lab_order_id=o.id
          JOIN hms.lab_results r ON r.lab_order_id=o.id AND r.lab_order_item_id=i.id AND r.specimen_id=s.id
          WHERE o.id=$1
        `, [labOrderId]);
        assert.equal(persisted.rowCount, 1);
        const row = persisted.rows[0];
        assert.equal(row.organization_id, organizationA);
        assert.equal(row.service_request_id, serviceRequestId);
        assert.equal(row.patient_id, patientA);
        assert.equal(row.encounter_id, encounterA);
        assert.equal(row.status, 'completed');
        assert.ok(row.submitted_at);
        assert.ok(row.completed_at);
        assert.equal(row.item_id, labOrderItemId);
        assert.equal(row.item_status, 'completed');
        assert.equal(row.test_id, testId);
        assert.equal(row.specimen_id, specimenId);
        assert.equal(row.specimen_status, 'processed');
        assert.equal(row.specimen_patient_id, patientA);
        assert.equal(row.specimen_encounter_id, encounterA);
        assert.equal(row.specimen_order_id, labOrderId);
        assert.equal(row.specimen_type, 'Whole blood');
        assert.equal(row.collected_by_staff_id, lifecycleActor.staffId);
        assert.equal(row.received_by_staff_id, lifecycleActor.staffId);
        assert.equal(row.processing_by_staff_id, lifecycleActor.staffId);
        assert.equal(row.processed_by_staff_id, lifecycleActor.staffId);
        assert.ok(row.collected_at && row.received_at && row.processing_at && row.processed_at);
        assert.equal(row.result_id, labResultId);
        assert.equal(row.result_status, 'final');
        assert.equal(row.result_text, 'Synthetic non-clinical result');
        assert.equal(row.critical_result, false);
        assert.equal(row.verified_by_staff_id, lifecycleActor.staffId);
        assert.ok(row.verified_at);
        assert.equal(row.result_patient_id, patientA);
        assert.equal(row.result_encounter_id, encounterA);
        assert.equal(row.result_specimen_id, specimenId);
        assert.equal(row.result_order_id, labOrderId);
        assert.equal(row.lab_order_item_id, labOrderItemId);

        const linkedAudit = await client.query(`
          SELECT action,entity_type,entity_id,user_id,organization_id,old_values,new_values
          FROM hms.audit_logs WHERE organization_id=$1 AND entity_id=ANY($2::uuid[]) ORDER BY occurred_at,id
        `, [organizationA, [labOrderId, specimenId, labResultId]]);
        const meaningfulAudit = linkedAudit.rows.map(({ action: auditAction, entity_id, user_id, organization_id }) => ({
          action: auditAction, entityId: entity_id, userId: user_id, organizationId: organization_id,
        }));
        assert.deepEqual(meaningfulAudit, [
          { action: 'lab_order.created', entityId: labOrderId, userId: lifecycleActor.appUserId, organizationId: organizationA },
          { action: 'lab_order.submitted', entityId: labOrderId, userId: lifecycleActor.appUserId, organizationId: organizationA },
          { action: 'lab_order.in_progress', entityId: labOrderId, userId: lifecycleActor.appUserId, organizationId: organizationA },
          { action: 'specimen.collected', entityId: specimenId, userId: lifecycleActor.appUserId, organizationId: organizationA },
          { action: 'specimen.received', entityId: specimenId, userId: lifecycleActor.appUserId, organizationId: organizationA },
          { action: 'specimen.processing', entityId: specimenId, userId: lifecycleActor.appUserId, organizationId: organizationA },
          { action: 'specimen.processed', entityId: specimenId, userId: lifecycleActor.appUserId, organizationId: organizationA },
          { action: 'lab_result.created', entityId: labResultId, userId: lifecycleActor.appUserId, organizationId: organizationA },
          { action: 'lab_result.preliminary', entityId: labResultId, userId: lifecycleActor.appUserId, organizationId: organizationA },
          { action: 'lab_result.final', entityId: labResultId, userId: lifecycleActor.appUserId, organizationId: organizationA },
          { action: 'lab_order.completed', entityId: labOrderId, userId: lifecycleActor.appUserId, organizationId: organizationA },
        ]);

        const beforeCrossOrganization = await snapshot();
        const foreignCreateRequests = [
          ['create an order for an Organization A patient', orderRoute, '/api/v1/lab-orders', orderPayload],
          ['create a specimen for an Organization A patient', specimenRoute, '/api/v1/specimens', {
            patientId: patientA, encounterId: encounterA, labOrderId, accessionNumber: `LTL-CROSS-${id().slice(0, 8)}`, specimenType: 'Whole blood',
          }],
          ['create a result for an Organization A patient', resultRoute, '/api/v1/lab-results', {
            labOrderId, labOrderItemId, specimenId, patientId: patientA, encounterId: encounterA, resultText: 'Foreign synthetic result',
          }],
        ];
        for (const [label, route, url, body] of foreignCreateRequests) {
          const denied = await readResponse(await callRoute(route, {
            url, authUserId: organizationBActor.authUserId, body,
          }));
          assert.equal(denied.status, 404, `Organization B cannot ${label}`);
          assert.equal(denied.body.success, false);
          assert.deepEqual(await snapshot(), beforeCrossOrganization, `${label} denial must preserve both organizations' synthetic state and audit history`);
        }
        for (const [entity, route, recordId, actionName] of [
          ['orders', orderActionRoute, labOrderId, 'start'],
          ['specimens', specimenActionRoute, specimenId, 'collect'],
          ['results', resultActionRoute, labResultId, 'verify'],
        ]) {
          const denied = await action(route, entity, recordId, actionName, organizationBActor.authUserId);
          assert.equal(denied.status, 404, `Organization B cannot ${actionName} Organization A ${entity}`);
          assert.equal(denied.body.success, false);
          assert.deepEqual(await snapshot(), beforeCrossOrganization, `cross-organization ${entity} denial must preserve both organizations' synthetic state and audit history`);
        }

        return {
          orderStatus: createdOrder.status,
          specimenStatus: createdSpecimen.status,
          resultStatus: createdResult.status,
          finalOrderStatus: completedOrder.status,
          deniedCount: requiredPermissions.length,
          crossOrganizationCount: foreignCreateRequests.length + 3,
          auditEventCount: meaningfulAudit.length,
          fixture,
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
    assert.equal(replay.result.orderStatus, 201);
    assert.equal(replay.result.specimenStatus, 201);
    assert.equal(replay.result.resultStatus, 201);
    assert.equal(replay.result.finalOrderStatus, 200);
    assert.equal(replay.result.deniedCount, 10);
    assert.equal(replay.result.crossOrganizationCount, 6);
    assert.equal(replay.result.auditEventCount, 11);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
