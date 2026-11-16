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
const permissions = [
  'medication_requests.create',
  'medication_dispenses.create',
  'medication_administrations.create',
];
const signingKeyId = 'medication-lifecycle-local-test-key';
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

async function invoke(route, endpoint, authUserId, body) {
  const token = await signedToken(authUserId);
  return route.POST(new Request(`http://127.0.0.1${endpoint}`, {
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
    [appUserId, authUserId, `mlc-${appUserId.slice(0, 8)}`],
  );
  await client.query(`
    INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
    VALUES($1,$2,$3,$4,'Synthetic',$5,'active')
  `, [staffId, organizationId, appUserId, `MLC-${staffId.slice(0, 8)}`, label]);
  await client.query(`
    INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
    VALUES($1,$2,$3,$4,true,false)
  `, [roleId, organizationId, `mlc-role-${roleId.slice(0, 8)}`, `Synthetic ${label} role`]);
  if (grants.length) {
    const result = await client.query(`
      INSERT INTO hms.role_permissions(role_id,permission_id)
      SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])
    `, [roleId, grants]);
    assert.equal(result.rowCount, grants.length, 'clean-install replay must register all granted medication permissions');
  }
  await client.query(`
    INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
    VALUES($1,$2,true,NULL,NULL)
  `, [appUserId, roleId]);
  return { authUserId, appUserId, staffId };
}

test('authenticated medication request creation links through dispensing and MAR and serializes concurrent limited-stock dispenses', {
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
        await recordCleanInstallBaseline({ client, baselineInfo, target, cleanInstallSeeds: seedDiscovery.seeds, provisionerRunId: runId });
        await applyMigrations({ client, baselineInfo, migrations, cleanInstallSeeds: seedDiscovery.seeds, targetProjectRef: 'local-test' });

        const catalog = await client.query(
          'SELECT code FROM hms.permissions WHERE code=ANY($1::text[]) ORDER BY code', [permissions],
        );
        assert.deepEqual(catalog.rows.map((row) => row.code), [...permissions].sort(),
          'clean-install replay must provide medication request, dispense, and administration permissions');

        process.env.DATABASE_URL = targetUrl;
        const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
        if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
        else delete process.env.DATABASE_CA_FILE;
        delete globalForDatabase.pgPool;

        let pool;
        try {
          ({ pool } = await import('../src/lib/database.ts'));
          const [requestRoute, dispenseRoute, administrationRoute] = await Promise.all([
            import('../src/app/api/v1/medication-requests/route.ts'),
            import('../src/app/api/v1/medication-dispenses/route.ts'),
            import('../src/app/api/v1/nursing/medication-administrations/route.ts'),
          ]);

          const organizationA = id();
          const organizationB = id();
          await client.query(`INSERT INTO hms.organizations(id,name,timezone)
            VALUES($1,$2,'UTC'),($3,$4,'UTC')`, [
            organizationA, `Synthetic Medication Lifecycle A ${organizationA}`,
            organizationB, `Synthetic Medication Lifecycle B ${organizationB}`,
          ]);
          const authorizedA = await createIdentity(client, organizationA, permissions, 'Lifecycle Authorized A');
          const authorizedRaceB = await createIdentity(client, organizationA, ['medication_dispenses.create'], 'Lifecycle Concurrent Authorized B');
          const noRequestCreate = await createIdentity(client, organizationA, permissions.filter((p) => p !== 'medication_requests.create'), 'Lifecycle No Request Permission');
          const noDispense = await createIdentity(client, organizationA, permissions.filter((p) => p !== 'medication_dispenses.create'), 'Lifecycle No Dispense Permission');
          const noAdministration = await createIdentity(client, organizationA, permissions.filter((p) => p !== 'medication_administrations.create'), 'Lifecycle No Administration Permission');
          const authorizedB = await createIdentity(client, organizationB, permissions, 'Lifecycle Authorized B');

          const facilityId = id();
          const patientId = id();
          const medicationId = id();
          const inventoryItemId = id();
          const inventoryLocationId = id();
          const inventoryBatchId = id();
          await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name,active)
            VALUES($1,$2,$3,'Synthetic medication lifecycle facility',true)`,
          [facilityId, organizationA, `MLC-F-${facilityId.slice(0, 8)}`]);
          await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata)
            VALUES($1,$2,$3,'Synthetic','Medication Lifecycle Patient','active','{}'::jsonb)`,
          [patientId, organizationA, `MLC-MRN-${patientId.slice(0, 8)}`]);
          const encounterId = id();
          await client.query(`INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
            VALUES($1,$2,$3,$4,'outpatient','in_progress','{}'::jsonb)`,
          [encounterId, facilityId, patientId, `MLC-ENC-${encounterId.slice(0, 8)}`]);
          await client.query(`INSERT INTO hms.medications(id,organization_id,code,generic_name,active,metadata)
            VALUES($1,$2,$3,'Synthetic lifecycle medication',true,'{}'::jsonb)`,
          [medicationId, organizationA, `MLC-MED-${medicationId.slice(0, 8)}`]);
          await client.query(`INSERT INTO hms.inventory_items
            (id,organization_id,medication_id,code,name,item_type,unit_of_measure,track_batch,track_expiry,active)
            VALUES($1,$2,$3,$4,'Synthetic lifecycle stock','MEDICATION','tablet',true,true,true)`,
          [inventoryItemId, organizationA, medicationId, `MLC-INV-${inventoryItemId.slice(0, 8)}`]);
          await client.query(`INSERT INTO hms.inventory_locations(id,facility_id,code,name,inventory_location_type,active)
            VALUES($1,$2,$3,'Synthetic lifecycle pharmacy','PHARMACY',true)`,
          [inventoryLocationId, facilityId, `MLC-LOC-${inventoryLocationId.slice(0, 8)}`]);
          await client.query(`INSERT INTO hms.inventory_batches(id,item_id,batch_number,lot_number,expiry_date)
            VALUES($1,$2,$3,$3,CURRENT_DATE+30)`,
          [inventoryBatchId, inventoryItemId, `MLC-BATCH-${inventoryBatchId.slice(0, 8)}`]);
          await client.query(`INSERT INTO hms.stock_balances(item_id,inventory_location_id,batch_id,quantity_on_hand,quantity_reserved)
            VALUES($1,$2,$3,4,0)`, [inventoryItemId, inventoryLocationId, inventoryBatchId]);

          const requestBody = {
            patientId,
            encounterId,
            medicationId,
            prescriptionNumber: `MLC-RX-${id()}`,
            doseText: 'Synthetic test fixture only',
            doseQuantity: 1,
            doseUnit: 'tablet',
            route: 'oral',
            frequencyText: 'Synthetic test fixture only',
            quantityPrescribed: 2,
            instructions: 'AUTOMATED SYNTHETIC TEST ONLY - NOT A CLINICAL DOSING INSTRUCTION',
            reason: 'AUTOMATED SYNTHETIC TEST ONLY',
          };
          const dispenseBody = (medicationRequestId, quantity = 1) => ({
            medicationRequestId,
            patientId,
            encounterId,
            medicationId,
            inventoryItemId,
            inventoryLocationId,
            inventoryBatchId,
            quantity,
            unit: 'tablet',
            instructions: 'AUTOMATED SYNTHETIC TEST ONLY - NOT A CLINICAL DISPENSE',
          });
          const administeredAt = new Date(Date.now() - 30_000).toISOString();
          const scheduledAt = new Date(Date.now() - 60_000).toISOString();
          const administrationBody = (medicationRequestId) => ({
            medicationRequestId,
            patientId,
            encounterId,
            medicationId,
            administeredAt,
            scheduledAt,
            doseQuantity: 1,
            doseUnit: 'tablet',
            route: 'oral',
            status: 'completed',
            note: 'AUTOMATED SYNTHETIC TEST ONLY',
          });

          const snapshot = async () => {
            const organizations = [organizationA, organizationB];
            const requests = await client.query(`SELECT to_jsonb(mr)::text AS row FROM hms.medication_requests mr
                JOIN hms.patients p ON p.id=mr.patient_id WHERE p.organization_id=ANY($1::uuid[]) ORDER BY mr.id`, [organizations]);
            const dispenses = await client.query(`SELECT to_jsonb(md)::text AS row FROM hms.medication_dispenses md
                JOIN hms.patients p ON p.id=md.patient_id WHERE p.organization_id=ANY($1::uuid[]) ORDER BY md.id`, [organizations]);
            const administrations = await client.query(`SELECT to_jsonb(ma)::text AS row FROM hms.medication_administrations ma
                JOIN hms.patients p ON p.id=ma.patient_id WHERE p.organization_id=ANY($1::uuid[]) ORDER BY ma.id`, [organizations]);
            const items = await client.query(`SELECT to_jsonb(i)::text AS row FROM hms.inventory_items i WHERE i.organization_id=ANY($1::uuid[]) ORDER BY i.id`, [organizations]);
            const locations = await client.query(`SELECT to_jsonb(l)::text AS row FROM hms.inventory_locations l
                JOIN hms.facilities f ON f.id=l.facility_id WHERE f.organization_id=ANY($1::uuid[]) ORDER BY l.id`, [organizations]);
            const batches = await client.query(`SELECT to_jsonb(b)::text AS row FROM hms.inventory_batches b
                JOIN hms.inventory_items i ON i.id=b.item_id WHERE i.organization_id=ANY($1::uuid[]) ORDER BY b.id`, [organizations]);
            const balances = await client.query(`SELECT to_jsonb(sb)::text AS row FROM hms.stock_balances sb
                JOIN hms.inventory_items i ON i.id=sb.item_id WHERE i.organization_id=ANY($1::uuid[]) ORDER BY sb.item_id,sb.batch_id`, [organizations]);
            const transactions = await client.query(`SELECT to_jsonb(st)::text AS row FROM hms.stock_transactions st
                JOIN hms.inventory_items i ON i.id=st.item_id WHERE i.organization_id=ANY($1::uuid[]) ORDER BY st.id`, [organizations]);
            const audits = await client.query(`SELECT to_jsonb(a)::text AS row FROM hms.audit_logs a WHERE a.organization_id=ANY($1::uuid[]) ORDER BY a.organization_id,a.occurred_at,a.id`, [organizations]);
            return Object.fromEntries([
              ['requests', requests], ['dispenses', dispenses], ['administrations', administrations],
              ['items', items], ['locations', locations], ['batches', batches], ['balances', balances],
              ['transactions', transactions], ['audits', audits],
            ].map(([key, result]) => [key, result.rows]));
          };

          const beforeDeniedRequest = await snapshot();
          const deniedRequest = await readResponse(await invoke(requestRoute, '/api/v1/medication-requests', noRequestCreate.authUserId, requestBody));
          assert.equal(deniedRequest.status, 403);
          assert.equal(deniedRequest.body.error.code, 'ForbiddenError');
          assert.deepEqual(await snapshot(), beforeDeniedRequest, 'missing medication_requests.create does not mutate related state');

          const requestResponse = await readResponse(await invoke(requestRoute, '/api/v1/medication-requests', authorizedA.authUserId, requestBody));
          assert.equal(requestResponse.status, 201);
          assert.equal(requestResponse.body.success, true);
          const medicationRequestId = requestResponse.body.data.id;
          assert.ok(medicationRequestId);
          assert.equal(requestResponse.body.data.patientId, patientId);
          assert.equal(requestResponse.body.data.encounterId, encounterId);
          assert.equal(requestResponse.body.data.medicationId, medicationId);
          assert.equal(requestResponse.body.data.status, 'active');
          assert.equal(requestResponse.body.data.intent, 'order');
          assert.equal(requestResponse.body.data.requestedByStaffId, authorizedA.staffId);

          const requestAudit = await client.query(`SELECT organization_id,user_id,action,entity_type,entity_id,patient_id,encounter_id
            FROM hms.audit_logs WHERE entity_id=$1 AND action='MEDICATION_REQUEST_CREATED'`, [medicationRequestId]);
          assert.equal(requestAudit.rowCount, 1);
          assert.deepEqual(requestAudit.rows[0], {
            organization_id: organizationA,
            user_id: authorizedA.appUserId,
            action: 'MEDICATION_REQUEST_CREATED',
            entity_type: 'medication_requests',
            entity_id: medicationRequestId,
            patient_id: patientId,
            encounter_id: encounterId,
          });

          const beforeCrossRequest = await snapshot();
          const crossRequest = await readResponse(await invoke(requestRoute, '/api/v1/medication-requests', authorizedB.authUserId, requestBody));
          assert.equal(crossRequest.status, 404);
          assert.equal(crossRequest.body.error.code, 'NotFoundError');
          assert.deepEqual(await snapshot(), beforeCrossRequest, 'Organization B cannot create a request for Organization A patient data');

          const beforeDeniedDispense = await snapshot();
          const deniedDispense = await readResponse(await invoke(dispenseRoute, '/api/v1/medication-dispenses', noDispense.authUserId, dispenseBody(medicationRequestId)));
          assert.equal(deniedDispense.status, 403);
          assert.equal(deniedDispense.body.error.code, 'ForbiddenError');
          assert.deepEqual(await snapshot(), beforeDeniedDispense, 'missing medication_dispenses.create leaves stock and lifecycle state unchanged');

          const beforeCrossDispense = await snapshot();
          const crossDispense = await readResponse(await invoke(dispenseRoute, '/api/v1/medication-dispenses', authorizedB.authUserId, dispenseBody(medicationRequestId)));
          assert.equal(crossDispense.status, 404);
          assert.equal(crossDispense.body.error.code, 'NotFoundError');
          assert.deepEqual(await snapshot(), beforeCrossDispense, 'Organization B cannot dispense Organization A medication request or stock');

          const beforeDeniedAdministration = await snapshot();
          const deniedAdministration = await readResponse(await invoke(administrationRoute, '/api/v1/nursing/medication-administrations', noAdministration.authUserId, administrationBody(medicationRequestId)));
          assert.equal(deniedAdministration.status, 403);
          assert.equal(deniedAdministration.body.error.code, 'ForbiddenError');
          assert.deepEqual(await snapshot(), beforeDeniedAdministration, 'missing medication_administrations.create leaves MAR, stock, and audit state unchanged');

          const beforeCrossAdministration = await snapshot();
          const crossAdministration = await readResponse(await invoke(administrationRoute, '/api/v1/nursing/medication-administrations', authorizedB.authUserId, administrationBody(medicationRequestId)));
          assert.equal(crossAdministration.status, 404);
          assert.equal(crossAdministration.body.error.code, 'NotFoundError');
          assert.deepEqual(await snapshot(), beforeCrossAdministration, 'Organization B cannot administer Organization A medication request');

          const dispenseResponse = await readResponse(await invoke(dispenseRoute, '/api/v1/medication-dispenses', authorizedA.authUserId, dispenseBody(medicationRequestId)));
          assert.equal(dispenseResponse.status, 201);
          assert.equal(dispenseResponse.body.success, true);
          const dispenseId = dispenseResponse.body.data.id;
          assert.ok(dispenseId);
          assert.equal(dispenseResponse.body.data.medicationRequestId, medicationRequestId);
          assert.equal(dispenseResponse.body.data.patientId, patientId);
          assert.equal(dispenseResponse.body.data.medicationId, medicationId);
          assert.equal(dispenseResponse.body.data.dispensedByStaffId, authorizedA.staffId);

          const administrationResponse = await readResponse(await invoke(administrationRoute, '/api/v1/nursing/medication-administrations', authorizedA.authUserId, administrationBody(medicationRequestId)));
          assert.equal(administrationResponse.status, 201);
          assert.equal(administrationResponse.body.success, true);
          const administration = administrationResponse.body.data;
          assert.ok(administration.id);
          assert.deepEqual({
            medication_request_id: administration.medication_request_id,
            patient_id: administration.patient_id,
            encounter_id: administration.encounter_id,
            medication_id: administration.medication_id,
            administered_by_staff_id: administration.administered_by_staff_id,
            status: administration.status,
            dose_quantity: Number(administration.dose_quantity),
          }, {
            medication_request_id: medicationRequestId,
            patient_id: patientId,
            encounter_id: encounterId,
            medication_id: medicationId,
            administered_by_staff_id: authorizedA.staffId,
            status: 'completed',
            dose_quantity: 1,
          });

          const persisted = await client.query(`
            SELECT p.organization_id,mr.id AS request_id,mr.patient_id,mr.encounter_id AS request_encounter_id,
                   mr.medication_id,mr.status AS request_status,mr.intent,mr.requested_by_staff_id,
                   md.id AS dispense_id,md.medication_request_id AS dispense_request_id,md.quantity::text AS dispensed_quantity,
                   md.dispensed_by_staff_id,ma.id AS administration_id,ma.medication_request_id AS administration_request_id,
                   ma.encounter_id AS administration_encounter_id,ma.administered_by_staff_id,ma.dose_quantity::text AS administered_quantity,
                   ma.status AS administration_status,sb.quantity_on_hand::text AS quantity_on_hand,
                   sb.quantity_reserved::text AS quantity_reserved,st.transaction_type,st.quantity::text AS stock_transaction_quantity,
                   st.reference_type,st.reference_id
            FROM hms.medication_requests mr
            JOIN hms.patients p ON p.id=mr.patient_id
            JOIN hms.medication_dispenses md ON md.medication_request_id=mr.id AND md.patient_id=mr.patient_id AND md.medication_id=mr.medication_id
            JOIN hms.medication_administrations ma ON ma.medication_request_id=mr.id AND ma.patient_id=mr.patient_id AND ma.medication_id=mr.medication_id
            JOIN hms.stock_balances sb ON sb.item_id=$2 AND sb.inventory_location_id=$3 AND sb.batch_id=$4
            JOIN hms.stock_transactions st ON st.reference_type='medication_dispense' AND st.reference_id=md.id
            WHERE mr.id=$1 AND p.organization_id=$5 AND md.id=$6 AND ma.id=$7
          `, [medicationRequestId, inventoryItemId, inventoryLocationId, inventoryBatchId, organizationA, dispenseId, administration.id]);
          assert.equal(persisted.rowCount, 1);
          assert.deepEqual(persisted.rows[0], {
            organization_id: organizationA,
            request_id: medicationRequestId,
            patient_id: patientId,
            request_encounter_id: encounterId,
            medication_id: medicationId,
            request_status: 'active',
            intent: 'order',
            requested_by_staff_id: authorizedA.staffId,
            dispense_id: dispenseId,
            dispense_request_id: medicationRequestId,
            dispensed_quantity: '1',
            dispensed_by_staff_id: authorizedA.staffId,
            administration_id: administration.id,
            administration_request_id: medicationRequestId,
            administration_encounter_id: encounterId,
            administered_by_staff_id: authorizedA.staffId,
            administered_quantity: '1',
            administration_status: 'completed',
            quantity_on_hand: '3',
            quantity_reserved: '0',
            transaction_type: 'DISPENSE',
            stock_transaction_quantity: '1',
            reference_type: 'medication_dispense',
            reference_id: dispenseId,
          });

          const audit = await client.query(`SELECT organization_id,user_id,action,entity_type,entity_id,patient_id,encounter_id
            FROM hms.audit_logs WHERE entity_id=ANY($1::uuid[]) ORDER BY action`, [[medicationRequestId, dispenseId, administration.id]]);
          assert.deepEqual(audit.rows, [
            { organization_id: organizationA, user_id: authorizedA.appUserId, action: 'MEDICATION_DISPENSE_RECORDED', entity_type: 'medication_dispenses', entity_id: dispenseId, patient_id: patientId, encounter_id: encounterId },
            { organization_id: organizationA, user_id: authorizedA.appUserId, action: 'MEDICATION_REQUEST_CREATED', entity_type: 'medication_requests', entity_id: medicationRequestId, patient_id: patientId, encounter_id: encounterId },
            { organization_id: organizationA, user_id: authorizedA.appUserId, action: 'NURSING_MEDICATION_COMPLETED', entity_type: 'medication_administrations', entity_id: administration.id, patient_id: patientId, encounter_id: encounterId },
          ]);

          const competingRequestResponses = [];
          for (const requestIndex of [1, 2]) {
            competingRequestResponses.push(await readResponse(await invoke(
              requestRoute,
              '/api/v1/medication-requests',
              authorizedA.authUserId,
              { ...requestBody, prescriptionNumber: `MLC-RACE-RX-${requestIndex}-${id()}` },
            )));
          }
          assert.ok(competingRequestResponses.every((response) => response.status === 201));
          const competingRequestIds = competingRequestResponses.map((response) => response.body.data.id);
          assert.equal(new Set(competingRequestIds).size, 2, 'the competing dispenses use distinct persisted requests');

          const beforeConcurrentDispenses = await snapshot();
          assert.deepEqual(beforeConcurrentDispenses.balances.map((row) => JSON.parse(row.row))
            .filter((row) => row.item_id === inventoryItemId)
            .map((row) => [Number(row.quantity_on_hand), Number(row.quantity_reserved)]), [[3, 0]],
          'three unreserved synthetic units are available before the race');

          // Both requests consume two units. After the winner, one positive unit remains
          // in the sole eligible batch, so the loser follows normal FEFO selection and
          // reaches the insufficient-stock conflict rather than the override check.
          const concurrentDispenseResponses = await Promise.all([
            invoke(dispenseRoute, '/api/v1/medication-dispenses', authorizedA.authUserId, dispenseBody(competingRequestIds[0], 2))
              .then(readResponse),
            invoke(dispenseRoute, '/api/v1/medication-dispenses', authorizedRaceB.authUserId, dispenseBody(competingRequestIds[1], 2))
              .then(readResponse),
          ]);
          const successfulDispenses = concurrentDispenseResponses
            .map((response, index) => ({ response, actor: [authorizedA, authorizedRaceB][index] }))
            .filter(({ response }) => response.status === 201);
          const rejectedDispenses = concurrentDispenseResponses.filter((response) => response.status !== 201);
          assert.equal(successfulDispenses.length, 1, 'exactly one competing authenticated dispense succeeds');
          assert.equal(rejectedDispenses.length, 1, 'exactly one competing authenticated dispense is rejected');
          assert.equal(rejectedDispenses[0].status, 409);
          assert.equal(rejectedDispenses[0].body.success, false);
          assert.equal(rejectedDispenses[0].body.error.code, 'ConflictError');
          assert.match(rejectedDispenses[0].body.error.message, /Insufficient available stock/,
            'the losing request fails specifically because the shared balance was consumed');

          const winningResponse = successfulDispenses[0].response;
          const winningActor = successfulDispenses[0].actor;
          const winningDispenseId = winningResponse.body.data.id;
          const winningRequestId = winningResponse.body.data.medicationRequestId;
          const losingRequestId = competingRequestIds.find((requestId) => requestId !== winningRequestId);
          assert.ok(winningDispenseId);
          assert.ok(winningRequestId);
          assert.ok(losingRequestId);
          assert.equal(winningResponse.body.data.dispensedByStaffId, winningActor.staffId);

          const afterConcurrentDispenses = await snapshot();
          assert.deepEqual(afterConcurrentDispenses.requests, beforeConcurrentDispenses.requests,
            'dispensing does not change either medication-request record or status');
          assert.equal(afterConcurrentDispenses.dispenses.length, beforeConcurrentDispenses.dispenses.length + 1,
            'only the successful dispense is durable');
          assert.equal(afterConcurrentDispenses.transactions.length, beforeConcurrentDispenses.transactions.length + 1,
            'only the successful stock consumption transaction is durable');
          assert.equal(afterConcurrentDispenses.audits.length, beforeConcurrentDispenses.audits.length + 2,
            'the successful dispense writes its two defined audit events and the rejected attempt writes none');
          assert.deepEqual(afterConcurrentDispenses.administrations, beforeConcurrentDispenses.administrations,
            'the dispense route does not create a MAR record');
          assert.equal(afterConcurrentDispenses.balances.length, beforeConcurrentDispenses.balances.length,
            'the race does not create an extra stock-balance row');
          assert.deepEqual(afterConcurrentDispenses.items, beforeConcurrentDispenses.items);
          assert.deepEqual(afterConcurrentDispenses.locations, beforeConcurrentDispenses.locations);
          assert.deepEqual(afterConcurrentDispenses.batches, beforeConcurrentDispenses.batches);

          const racePersistence = await client.query(`
            SELECT p.organization_id,mr.id AS request_id,mr.status AS request_status,
                   d.id AS dispense_id,d.medication_request_id,d.patient_id,d.encounter_id,d.medication_id,
                   d.dispensed_by_staff_id,d.quantity::text AS dispense_quantity,
                   st.id AS stock_transaction_id,st.transaction_type,st.item_id,st.from_location_id,
                   st.batch_id,st.quantity::text AS stock_quantity,st.reference_type,st.reference_id
            FROM hms.medication_dispenses d
            JOIN hms.medication_requests mr ON mr.id=d.medication_request_id
            JOIN hms.patients p ON p.id=mr.patient_id
            JOIN hms.stock_transactions st ON st.reference_type='medication_dispense' AND st.reference_id=d.id
            WHERE mr.id=ANY($1::uuid[]) AND p.organization_id=$2
            ORDER BY d.id`, [competingRequestIds, organizationA]);
          assert.equal(racePersistence.rowCount, 1);
          const stockTransactionId = racePersistence.rows[0].stock_transaction_id;
          assert.ok(stockTransactionId,
            'the winning dispense has one persisted stock transaction identifier');
          assert.deepEqual(racePersistence.rows[0], {
            organization_id: organizationA,
            request_id: winningRequestId,
            request_status: 'active',
            dispense_id: winningDispenseId,
            medication_request_id: winningRequestId,
            patient_id: patientId,
            encounter_id: encounterId,
            medication_id: medicationId,
            dispensed_by_staff_id: winningActor.staffId,
            dispense_quantity: '2',
            stock_transaction_id: stockTransactionId,
            transaction_type: 'DISPENSE',
            item_id: inventoryItemId,
            from_location_id: inventoryLocationId,
            batch_id: inventoryBatchId,
            stock_quantity: '2',
            reference_type: 'medication_dispense',
            reference_id: winningDispenseId,
          });

          const losingDispense = await client.query(
            'SELECT count(*)::integer AS count FROM hms.medication_dispenses WHERE medication_request_id=$1',
            [losingRequestId],
          );
          assert.equal(losingDispense.rows[0].count, 0, 'the losing request has no durable dispense');
          const raceRequests = await client.query(
            'SELECT id,status FROM hms.medication_requests WHERE id=ANY($1::uuid[]) ORDER BY id',
            [competingRequestIds],
          );
          assert.deepEqual(raceRequests.rows, competingRequestIds.map((requestId) => ({ id: requestId, status: 'active' }))
            .sort((left, right) => left.id.localeCompare(right.id)));

          const finalBalance = await client.query(`
            SELECT quantity_on_hand::text AS quantity_on_hand,quantity_reserved::text AS quantity_reserved,
                   quantity_on_hand >= 0 AND quantity_reserved >= 0 AND quantity_reserved <= quantity_on_hand AS valid
            FROM hms.stock_balances
            WHERE item_id=$1 AND inventory_location_id=$2 AND batch_id=$3`,
          [inventoryItemId, inventoryLocationId, inventoryBatchId]);
          assert.deepEqual(finalBalance.rows, [{ quantity_on_hand: '1', quantity_reserved: '0', valid: true }]);

          const raceAudit = await client.query(`
            SELECT organization_id,user_id,action,entity_type,entity_id,new_values->>'dispenseId' AS inventory_dispense_id
            FROM hms.audit_logs
            WHERE organization_id=$1 AND (
              (action='MEDICATION_DISPENSE_RECORDED' AND entity_id=$2)
              OR (action='INVENTORY_DISPENSED' AND new_values->>'dispenseId'=$2::text)
            ) ORDER BY action`, [organizationA, winningDispenseId]);
          assert.deepEqual(raceAudit.rows, [
            {
              organization_id: organizationA,
              user_id: winningActor.appUserId,
              action: 'INVENTORY_DISPENSED',
              entity_type: 'stock_transactions',
              entity_id: stockTransactionId,
              inventory_dispense_id: winningDispenseId,
            },
            {
              organization_id: organizationA,
              user_id: winningActor.appUserId,
              action: 'MEDICATION_DISPENSE_RECORDED',
              entity_type: 'medication_dispenses',
              entity_id: winningDispenseId,
              inventory_dispense_id: null,
            },
          ]);

          return {
            requestStatus: requestResponse.status,
            dispenseStatus: dispenseResponse.status,
            administrationStatus: administrationResponse.status,
            missingPermissionStatuses: [deniedRequest.status, deniedDispense.status, deniedAdministration.status],
            crossOrganizationStatuses: [crossRequest.status, crossDispense.status, crossAdministration.status],
            requestId: medicationRequestId,
            dispenseId,
            administrationId: administration.id,
            concurrentStatuses: concurrentDispenseResponses.map((response) => response.status).sort((left, right) => left - right),
            concurrentFailureCode: rejectedDispenses[0].body.error.code,
            concurrentFailureMessage: rejectedDispenses[0].body.error.message,
            concurrentWinningDispenseId: winningDispenseId,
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

    assert.equal(replay.cleaned, true, 'the helper removed the exact run-owned disposable database');
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.deepEqual(replay.result.missingPermissionStatuses, [403, 403, 403]);
    assert.deepEqual(replay.result.crossOrganizationStatuses, [404, 404, 404]);
    assert.equal(replay.result.requestStatus, 201);
    assert.equal(replay.result.dispenseStatus, 201);
    assert.equal(replay.result.administrationStatus, 201);
    assert.deepEqual(replay.result.concurrentStatuses, [201, 409]);
    assert.equal(replay.result.concurrentFailureCode, 'ConflictError');
    assert.match(replay.result.concurrentFailureMessage, /Insufficient available stock/);
    assert.ok(replay.result.concurrentWinningDispenseId);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
