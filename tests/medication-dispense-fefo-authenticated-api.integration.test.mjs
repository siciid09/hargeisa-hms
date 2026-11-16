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
const signingKeyId = 'medication-dispense-fefo-local-key';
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

async function postDispense(route, authUserId, body) {
  const token = await signedToken(authUserId);
  return route.POST(new Request('http://127.0.0.1/api/v1/medication-dispenses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

test('authenticated medication dispense enforces FEFO across persisted inventory batches', {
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
        `SELECT id FROM hms.permissions WHERE code='medication_dispenses.create'`,
      );
      assert.equal(permission.rowCount, 1, 'clean-install replay provides the existing dispensing permission');

      process.env.DATABASE_URL = targetUrl;
      const caFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(caFile)) process.env.DATABASE_CA_FILE = caFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const route = await import('../src/app/api/v1/medication-dispenses/route.ts');
        const organizationId = id();
        const authUserId = id();
        const appUserId = id();
        const staffId = id();
        const roleId = id();
        const patientId = id();
        const medicationId = id();
        const requestId = id();
        const facilityId = id();
        const itemId = id();
        const locationId = id();
        const earliestBatchId = id();
        const laterBatchId = id();

        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2)', [
          organizationId, `Synthetic FEFO API ${organizationId}`,
        ]);
        await client.query(
          `INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,'active')`,
          [appUserId, authUserId, `fefo-api-${appUserId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
           VALUES($1,$2,$3,$4,'Synthetic','FEFO Pharmacist','active')`,
          [staffId, organizationId, appUserId, `FEFO-${staffId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
           VALUES($1,$2,$3,'Synthetic FEFO API Role',true,false)`,
          [roleId, organizationId, `fefo-api-${roleId.slice(0, 8)}`],
        );
        const grant = await client.query(
          `INSERT INTO hms.role_permissions(role_id,permission_id)
           SELECT $1,p.id FROM hms.permissions p WHERE p.code='medication_dispenses.create'`,
          [roleId],
        );
        assert.equal(grant.rowCount, 1);
        await client.query(
          `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
           VALUES($1,$2,true,NULL,NULL)`,
          [appUserId, roleId],
        );
        await client.query(
          `INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name)
           VALUES($1,$2,$3,'Synthetic','FEFO Patient')`,
          [patientId, organizationId, `FEFO-MRN-${patientId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.medications(id,organization_id,code,generic_name,active)
           VALUES($1,$2,$3,'Synthetic FEFO medication',true)`,
          [medicationId, organizationId, `FEFO-MED-${medicationId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.medication_requests(id,patient_id,medication_id,status,intent,reason,instructions)
           VALUES($1,$2,$3,'active','order','AUTOMATED SYNTHETIC TEST FIXTURE ONLY',
             'AUTOMATED SYNTHETIC TEST ONLY - NOT A CLINICAL DOSING INSTRUCTION')`,
          [requestId, patientId, medicationId],
        );
        await client.query(
          `INSERT INTO hms.facilities(id,organization_id,code,name,active)
           VALUES($1,$2,$3,'Synthetic FEFO pharmacy facility',true)`,
          [facilityId, organizationId, `FEFO-FAC-${facilityId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.inventory_items(id,organization_id,medication_id,code,name,item_type,unit_of_measure,
                                           track_batch,track_expiry,active)
           VALUES($1,$2,$3,$4,'Synthetic FEFO inventory item','MEDICATION','synthetic-unit',true,true,true)`,
          [itemId, organizationId, medicationId, `FEFO-ITEM-${itemId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.inventory_locations(id,facility_id,code,name,inventory_location_type,active)
           VALUES($1,$2,$3,'Synthetic FEFO pharmacy location','PHARMACY',true)`,
          [locationId, facilityId, `FEFO-LOC-${locationId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.inventory_batches(id,item_id,batch_number,lot_number,expiry_date)
           VALUES($1,$3,$4,$4,CURRENT_DATE + 10),($2,$3,$5,$5,CURRENT_DATE + 20)`,
          [earliestBatchId, laterBatchId, itemId, `FEFO-EARLY-${earliestBatchId.slice(0, 8)}`, `FEFO-LATER-${laterBatchId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.stock_balances(item_id,inventory_location_id,batch_id,quantity_on_hand,quantity_reserved)
           VALUES($1,$2,$3,2,0),($1,$2,$4,3,0)`,
          [itemId, locationId, earliestBatchId, laterBatchId],
        );

        const snapshot = async () => {
          const dispenses = await client.query(
              `SELECT to_jsonb(d) AS record FROM hms.medication_dispenses d
               JOIN hms.patients p ON p.id=d.patient_id
               WHERE p.organization_id=$1 ORDER BY d.id`,
              [organizationId],
            );
          const transactions = await client.query(
              `SELECT to_jsonb(t) AS record FROM hms.stock_transactions t WHERE t.item_id=$1 ORDER BY t.id`,
              [itemId],
            );
          const balances = await client.query(
              `SELECT to_jsonb(b) AS record FROM hms.stock_balances b WHERE b.item_id=$1 ORDER BY b.batch_id`,
              [itemId],
            );
          const audits = await client.query(
              `SELECT to_jsonb(a) AS record FROM hms.audit_logs a WHERE a.organization_id=$1 ORDER BY a.id`,
              [organizationId],
            );
          return {
            dispenses: dispenses.rows,
            transactions: transactions.rows,
            balances: balances.rows,
            audits: audits.rows,
          };
        };
        const body = {
          medicationRequestId: requestId,
          patientId,
          medicationId,
          inventoryItemId: itemId,
          inventoryLocationId: locationId,
          inventoryBatchId: earliestBatchId,
          quantity: 1,
          unit: 'synthetic-unit',
          instructions: 'AUTOMATED SYNTHETIC TEST ONLY - NOT A CLINICAL DISPENSE',
        };

        const beforeDispense = await snapshot();
        assert.equal(beforeDispense.dispenses.length, 0);
        assert.equal(beforeDispense.transactions.length, 0);
        const authorized = await readResponse(await postDispense(route, authUserId, body));
        assert.equal(authorized.status, 201);
        assert.equal(authorized.body.success, true);
        const dispenseId = authorized.body.data.id;
        assert.ok(dispenseId);
        assert.equal(authorized.body.data.dispensedByStaffId, staffId);
        assert.equal(authorized.body.data.lotNumber, `FEFO-EARLY-${earliestBatchId.slice(0, 8)}`);

        const persisted = await client.query(
          `SELECT d.medication_request_id,d.dispensed_by_staff_id,d.status,d.lot_number,
                  st.batch_id AS transaction_batch_id,st.quantity::text,
                  early.quantity_on_hand::text AS earliest_remaining,
                  later.quantity_on_hand::text AS later_remaining
           FROM hms.medication_dispenses d
           JOIN hms.stock_transactions st ON st.reference_type='medication_dispense' AND st.reference_id=d.id
           JOIN hms.stock_balances early ON early.item_id=st.item_id AND early.inventory_location_id=st.from_location_id AND early.batch_id=$2
           JOIN hms.stock_balances later ON later.item_id=st.item_id AND later.inventory_location_id=st.from_location_id AND later.batch_id=$3
           WHERE d.id=$1`,
          [dispenseId, earliestBatchId, laterBatchId],
        );
        assert.deepEqual(persisted.rows, [{
          medication_request_id: requestId,
          dispensed_by_staff_id: staffId,
          status: 'completed',
          lot_number: `FEFO-EARLY-${earliestBatchId.slice(0, 8)}`,
          transaction_batch_id: earliestBatchId,
          quantity: '1',
          earliest_remaining: '1',
          later_remaining: '3',
        }]);
        const auditEvents = await client.query(
          `SELECT action,user_id,new_values FROM hms.audit_logs
           WHERE organization_id=$1 AND (
             (action='MEDICATION_DISPENSE_RECORDED' AND entity_id=$2)
             OR (action='INVENTORY_DISPENSED' AND new_values->>'dispenseId'=$2::text)
           ) ORDER BY action`,
          [organizationId, dispenseId],
        );
        assert.deepEqual(auditEvents.rows.map((event) => event.action), [
          'INVENTORY_DISPENSED', 'MEDICATION_DISPENSE_RECORDED',
        ]);
        assert.ok(auditEvents.rows.every((event) => event.user_id === appUserId));
        assert.ok(auditEvents.rows.every((event) => event.new_values.batchId === earliestBatchId
          || event.new_values.inventoryBatchId === earliestBatchId));

        const beforeWrongBatch = await snapshot();
        const wrongBatch = await readResponse(await postDispense(route, authUserId, {
          ...body,
          inventoryBatchId: laterBatchId,
        }));
        assert.equal(wrongBatch.status, 403,
          'a caller with dispensing permission but without inventory.fefo_override cannot select a later-expiry batch');
        assert.equal(wrongBatch.body.success, false);
        assert.equal(wrongBatch.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), beforeWrongBatch,
          'a denied later-batch request leaves dispense, stock, and audit rows unchanged');

        return { dispenseId, fefoDeniedStatus: wrongBatch.status };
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

    assert.equal(replay.cleaned, true, 'the helper removed the exact run-owned disposable database');
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.ok(replay.result.dispenseId);
    assert.equal(replay.result.fefoDeniedStatus, 403);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
