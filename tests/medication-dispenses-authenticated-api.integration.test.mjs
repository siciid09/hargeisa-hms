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
const signingKeyId = 'medication-dispense-local-integration-key';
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

async function invokePost(route, authUserId, body) {
  const token = await signedToken(authUserId);
  return route.POST(new Request('http://127.0.0.1/api/v1/medication-dispenses', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  }));
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, { organizationId, authUserId, appUserId, staffId, roleId, code, grants }) {
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `mdi-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Dispense Actor','active')`,
    [staffId, organizationId, appUserId, `MDI-${staffId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [roleId, organizationId, code, `Synthetic ${code}`],
  );
  const grantResult = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
    [roleId, grants],
  );
  assert.equal(grantResult.rowCount, grants.length, 'the clean-install permission catalog must provide each requested grant');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
     VALUES($1,$2,true,NULL,NULL)`,
    [appUserId, roleId],
  );
  return { authUserId, appUserId, staffId };
}

test('medication dispense API verifies JWT/RBAC, trusted staff identity, and organization scope', {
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
      assert.equal(permission.rowCount, 1, 'clean-install replay must register medication_dispenses.create');

      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const route = await import('../src/app/api/v1/medication-dispenses/route.ts');

        const organizationA = id();
        const organizationB = id();
        const authorizedA = {
          organizationId: organizationA, authUserId: id(), appUserId: id(), staffId: id(), roleId: id(),
          code: `med-dispense-authorized-${id()}`, grants: ['medication_dispenses.create'],
        };
        const deniedA = {
          organizationId: organizationA, authUserId: id(), appUserId: id(), staffId: id(), roleId: id(),
          code: `med-dispense-denied-${id()}`, grants: [],
        };
        const authorizedB = {
          organizationId: organizationB, authUserId: id(), appUserId: id(), staffId: id(), roleId: id(),
          code: `med-dispense-other-org-${id()}`, grants: ['medication_dispenses.create'],
        };

        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2),($3,$4)', [
          organizationA, `Synthetic Medication Dispense A ${organizationA}`,
          organizationB, `Synthetic Medication Dispense B ${organizationB}`,
        ]);
        await createIdentity(client, authorizedA);
        await createIdentity(client, deniedA);
        await createIdentity(client, authorizedB);

        const patientA = id();
        const medicationA = id();
        const requestA = id();
        const facilityA = id();
        const itemA = id();
        const locationA = id();
        const batchA = id();
        const patientB = id();
        const medicationB = id();
        await client.query(
          `INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name)
           VALUES($1,$2,$3,'Synthetic','Medication Patient A'),($4,$5,$6,'Synthetic','Medication Patient B')`,
          [patientA, organizationA, `MDI-MRN-${patientA.slice(0, 8)}`, patientB, organizationB, `MDI-MRN-${patientB.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.medications(id,organization_id,code,generic_name,active)
           VALUES($1,$2,$3,'Synthetic test medication A',true),($4,$5,$6,'Synthetic test medication B',true)`,
          [medicationA, organizationA, `MDI-MED-${medicationA.slice(0, 8)}`, medicationB, organizationB, `MDI-MED-${medicationB.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.medication_requests(id,patient_id,medication_id,status,intent,reason,instructions)
           VALUES($1,$2,$3,'active','order','AUTOMATED SYNTHETIC TEST FIXTURE ONLY',
             'AUTOMATED SYNTHETIC TEST ONLY - NOT A CLINICAL DOSING INSTRUCTION')`,
          [requestA, patientA, medicationA],
        );
        await client.query(
          `INSERT INTO hms.facilities(id,organization_id,code,name,active)
           VALUES($1,$2,$3,'Synthetic test pharmacy facility',true)`,
          [facilityA, organizationA, `MDI-FAC-${facilityA.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.inventory_items
             (id,organization_id,medication_id,code,name,item_type,unit_of_measure,track_batch,track_expiry,active)
           VALUES($1,$2,$3,$4,'Synthetic test medication stock','MEDICATION','synthetic-test-unit',true,true,true)`,
          [itemA, organizationA, medicationA, `MDI-INV-${itemA.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.inventory_locations(id,facility_id,code,name,inventory_location_type,active)
           VALUES($1,$2,$3,'Synthetic test pharmacy location','PHARMACY',true)`,
          [locationA, facilityA, `MDI-LOC-${locationA.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.inventory_batches(id,item_id,batch_number,lot_number,expiry_date)
           VALUES($1,$2,$3,$3,CURRENT_DATE + 30)`,
          [batchA, itemA, `MDI-BATCH-${batchA.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.stock_balances(item_id,inventory_location_id,batch_id,quantity_on_hand,quantity_reserved)
           VALUES($1,$2,$3,2,0)`,
          [itemA, locationA, batchA],
        );

        const body = {
          medicationRequestId: requestA,
          patientId: patientA,
          medicationId: medicationA,
          inventoryItemId: itemA,
          inventoryLocationId: locationA,
          inventoryBatchId: batchA,
          quantity: 1,
          unit: 'synthetic-test-unit',
          instructions: 'AUTOMATED SYNTHETIC TEST ONLY - NOT A CLINICAL DISPENSE',
          dispensedByStaffId: deniedA.staffId,
        };
        const organizationIds = [organizationA, organizationB];
        const itemIds = [itemA];
        const snapshot = async () => {
          const dispenses = await client.query(`SELECT count(*)::integer AS count FROM hms.medication_dispenses d
                          JOIN hms.patients p ON p.id=d.patient_id
                          WHERE p.organization_id=ANY($1::uuid[])`, [organizationIds]);
          const stockTransactions = await client.query('SELECT count(*)::integer AS count FROM hms.stock_transactions WHERE item_id=ANY($1::uuid[])', [itemIds]);
          const balances = await client.query(`SELECT item_id,batch_id,quantity_on_hand::text,quantity_reserved::text
                          FROM hms.stock_balances WHERE item_id=ANY($1::uuid[]) ORDER BY item_id,batch_id`, [itemIds]);
          const auditEvents = await client.query(`SELECT count(*)::integer AS count FROM hms.audit_logs
                          WHERE action IN ('MEDICATION_DISPENSE_RECORDED','INVENTORY_DISPENSED')`);
          return {
            dispenseCount: dispenses.rows[0].count,
            stockTransactionCount: stockTransactions.rows[0].count,
            balances: balances.rows,
            auditCount: auditEvents.rows[0].count,
          };
        };

        const beforeAuthorized = await snapshot();
        assert.equal(beforeAuthorized.dispenseCount, 0);
        assert.equal(beforeAuthorized.stockTransactionCount, 0);
        assert.equal(beforeAuthorized.auditCount, 0);
        assert.deepEqual(beforeAuthorized.balances, [{
          item_id: itemA,
          batch_id: batchA,
          quantity_on_hand: '2',
          quantity_reserved: '0',
        }]);
        const created = await readResponse(await invokePost(route, authorizedA.authUserId, body));
        assert.equal(created.status, 201);
        assert.equal(created.body.success, true);
        assert.equal(created.body.data.patientId, patientA);
        assert.equal(created.body.data.medicationRequestId, requestA);
        assert.equal(created.body.data.dispensedByStaffId, authorizedA.staffId, 'the request body cannot spoof the authenticated staff identity');
        const dispenseId = created.body.data.id;
        assert.ok(dispenseId);

        const persisted = await client.query(
          `SELECT p.organization_id,md.patient_id,md.medication_id,md.medication_request_id,
                  md.dispensed_by_staff_id,md.quantity::text,md.unit,md.lot_number,md.status
           FROM hms.medication_dispenses md
           JOIN hms.patients p ON p.id=md.patient_id
           WHERE md.id=$1`,
          [dispenseId],
        );
        assert.equal(persisted.rowCount, 1);
        assert.deepEqual(persisted.rows[0], {
          organization_id: organizationA,
          patient_id: patientA,
          medication_id: medicationA,
          medication_request_id: requestA,
          dispensed_by_staff_id: authorizedA.staffId,
          quantity: '1',
          unit: 'synthetic-test-unit',
          lot_number: `MDI-BATCH-${batchA.slice(0, 8)}`,
          status: 'completed',
        });

        const stockMovement = await client.query(
          `SELECT transaction_type,quantity::text,item_id,batch_id,reference_type,reference_id
           FROM hms.stock_transactions WHERE reference_type='medication_dispense' AND reference_id=$1`,
          [dispenseId],
        );
        assert.equal(stockMovement.rowCount, 1);
        assert.deepEqual(stockMovement.rows[0], {
          transaction_type: 'DISPENSE',
          quantity: '1',
          item_id: itemA,
          batch_id: batchA,
          reference_type: 'medication_dispense',
          reference_id: dispenseId,
        });
        const balance = await client.query(
          `SELECT quantity_on_hand::text,quantity_reserved::text FROM hms.stock_balances
           WHERE item_id=$1 AND inventory_location_id=$2 AND batch_id=$3`,
          [itemA, locationA, batchA],
        );
        assert.deepEqual(balance.rows[0], { quantity_on_hand: '1', quantity_reserved: '0' });

        const audit = await client.query(
          `SELECT action,entity_type,entity_id,user_id,new_values
           FROM hms.audit_logs
           WHERE (entity_type='medication_dispenses' AND entity_id=$1)
              OR (action='INVENTORY_DISPENSED' AND new_values->>'dispenseId'=$1::text)
           ORDER BY action`,
          [dispenseId],
        );
        assert.deepEqual(audit.rows.map((row) => row.action), ['INVENTORY_DISPENSED', 'MEDICATION_DISPENSE_RECORDED']);
        assert.ok(audit.rows.every((row) => row.user_id === authorizedA.appUserId), 'audit events use the authenticated app user');
        assert.ok(audit.rows.some((row) => row.entity_type === 'medication_dispenses' && row.entity_id === dispenseId));

        const beforeDenied = await snapshot();
        const denied = await readResponse(await invokePost(route, deniedA.authUserId, body));
        assert.equal(denied.status, 403);
        assert.equal(denied.body.success, false);
        assert.equal(denied.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), beforeDenied, 'missing permission causes no dispense, stock, or audit mutation');

        const beforeCrossOrganization = await snapshot();
        const crossOrganization = await readResponse(await invokePost(route, authorizedB.authUserId, {
          medicationRequestId: requestA,
          patientId: patientB,
          medicationId: medicationB,
          quantity: 1,
          unit: 'synthetic-test-unit',
          instructions: 'AUTOMATED SYNTHETIC TEST ONLY - NOT A CLINICAL DISPENSE',
        }));
        assert.equal(crossOrganization.status, 404);
        assert.equal(crossOrganization.body.success, false);
        assert.equal(crossOrganization.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), beforeCrossOrganization, 'cross-organization request reference causes no dispense, stock, or audit mutation');

        return { dispenseId, permissionVerified: true, cleanupVerifiedByHelper: true };
      } finally {
        if (pool) await pool.end();
        if (previousPool === undefined) delete globalForDatabase.pgPool;
        else globalForDatabase.pgPool = previousPool;
      }
    } });

    assert.equal(replay.cleaned, true, 'the helper removed the exact run-owned disposable database');
    assert.equal(replay.result.permissionVerified, true);
    assert.equal(replay.result.cleanupVerifiedByHelper, true);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
  }
});
