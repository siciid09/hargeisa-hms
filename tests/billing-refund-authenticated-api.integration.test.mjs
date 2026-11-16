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
const signingKeyId = 'billing-refund-local-integration-key';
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

async function invokePost(route, pathSegments, authUserId, body, extraHeaders = {}) {
  const token = await signedToken(authUserId);
  const request = new Request(`http://127.0.0.1/api/v1/billing/${pathSegments.join('/')}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
  return route.POST(request, { params: Promise.resolve({ path: pathSegments }) });
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, { organizationId, authUserId, appUserId, staffId, roleId, code, name, grants }) {
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `bri-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Refund Actor','active')`,
    [staffId, organizationId, appUserId, `BRI-${staffId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [roleId, organizationId, code, name],
  );
  const insertedGrants = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
    [roleId, grants],
  );
  assert.equal(insertedGrants.rowCount, grants.length, 'clean-install migrations must provide each required Billing permission');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
     VALUES($1,$2,true,NULL,NULL)`,
    [appUserId, roleId],
  );
}

test('Billing refund API verifies JWT/RBAC and scopes refund actions to the authenticated organization', {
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
        const route = await import('../src/app/api/v1/billing/[...path]/route.ts');
        const billing = await import('../src/modules/billing/billing.service.ts');

        const organizationA = id();
        const organizationB = id();
        const requesterAuthId = id();
        const requesterAppId = id();
        const reviewerAuthId = id();
        const reviewerAppId = id();
        const processorAuthId = id();
        const processorAppId = id();
        const orgBAuthId = id();
        const orgBAppId = id();
        const userSpecs = [
          { organizationId: organizationA, authUserId: requesterAuthId, appUserId: requesterAppId, staffId: id(), roleId: id(), code: `refund-requester-${id()}`, name: 'Synthetic Refund Requester', grants: ['billing.refunds.create'] },
          { organizationId: organizationA, authUserId: reviewerAuthId, appUserId: reviewerAppId, staffId: id(), roleId: id(), code: `refund-reviewer-${id()}`, name: 'Synthetic Refund Reviewer', grants: ['billing.refunds.approve'] },
          { organizationId: organizationA, authUserId: processorAuthId, appUserId: processorAppId, staffId: id(), roleId: id(), code: `refund-processor-${id()}`, name: 'Synthetic Refund Processor', grants: ['billing.refunds.process'] },
          { organizationId: organizationB, authUserId: orgBAuthId, appUserId: orgBAppId, staffId: id(), roleId: id(), code: `refund-other-org-${id()}`, name: 'Synthetic Other Organization Reviewer', grants: ['billing.refunds.approve'] },
        ];

        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2),($3,$4)', [
          organizationA, `Synthetic Billing Refund A ${organizationA}`, organizationB, `Synthetic Billing Refund B ${organizationB}`,
        ]);
        for (const spec of userSpecs) await createIdentity(client, spec);

        const facilityId = id();
        const patientId = id();
        const encounterId = id();
        const chargeId = id();
        const auth = {
          userId: requesterAuthId,
          organizationId: organizationA,
          organizationName: `Synthetic Billing Refund A ${organizationA}`,
          role: 'synthetic-refund-requester',
          roleName: 'Synthetic Billing Refund Requester',
        };
        await client.query('INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES($1,$2,$3,$4,true)', [
          facilityId, organizationA, `BRI-${facilityId.slice(0, 8)}`, 'Synthetic Billing Refund Facility',
        ]);
        await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,status,metadata)
          VALUES($1,$2,$3,'Synthetic Refund Patient','active','{}'::jsonb)`, [
          patientId, organizationA, `BRI-MRN-${patientId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
          VALUES($1,$2,$3,$4,'outpatient','completed','{}'::jsonb)`, [
          encounterId, facilityId, patientId, `BRI-ENC-${encounterId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.charge_catalog(id,organization_id,code,name,category,default_price,taxable,active,metadata)
          VALUES($1,$2,$3,'Synthetic consultation charge','test',0,false,true,'{}'::jsonb)`, [
          chargeId, organizationA, `BRI-${chargeId.slice(0, 8)}`,
        ]);
        const priceList = await client.query(`INSERT INTO hms.price_lists(organization_id,name,currency,effective_from,active,created_by_user_id)
          VALUES($1,'Synthetic refund price list','USD',CURRENT_DATE,true,$2) RETURNING id`, [organizationA, requesterAppId]);
        await client.query(`INSERT INTO hms.price_list_items(organization_id,price_list_id,charge_id,price,created_by_user_id)
          VALUES($1,$2,$3,'20.00',$4)`, [organizationA, priceList.rows[0].id, chargeId, requesterAppId]);

        const charge = await billing.createCharge(auth, {
          patientId, encounterId, serviceId: chargeId,
          description: 'Synthetic authenticated refund integration charge', quantity: '1.000',
        }, `charge-${id()}`);
        const invoice = await billing.createInvoice(auth, { patientId, encounterId }, `invoice-${id()}`);
        await billing.addInvoiceItem(auth, invoice.id, { chargeId: charge.id });
        const issued = await billing.invoiceAction(auth, invoice.id, 'issue', {});
        assert.equal(issued.status, 'issued');
        const payment = await billing.createPayment(auth, {
          patientId, invoiceId: invoice.id, amount: '20.00', currency: 'USD', paymentMethod: 'cash',
        }, `payment-${id()}`);
        const allocation = await billing.allocatePayment(auth, payment.id, {
          invoiceId: invoice.id, amount: '20.00',
        }, `allocation-${id()}`);
        assert.equal(allocation.invoice.status, 'paid');

        const requestedResponse = await invokePost(route, ['payments', payment.id, 'refunds'], requesterAuthId, {
          invoiceId: invoice.id, amount: '5.00', reason: 'Synthetic API refund request',
        }, { 'Idempotency-Key': `refund-api-${id()}` });
        const requested = await readResponse(requestedResponse);
        assert.equal(requested.status, 201);
        assert.equal(requested.body.success, true);
        assert.equal(requested.body.data.status, 'requested');
        const refundId = requested.body.data.id;

        const snapshot = async () => {
          const result = await client.query(`
            SELECT r.status AS refund_status, p.status AS payment_status,
                   i.status AS invoice_status, i.paid_amount::text AS paid_amount,
                   i.balance_amount::text AS balance_amount,
                   (SELECT count(*)::int FROM hms.audit_logs a
                    WHERE a.organization_id=$1 AND a.entity_type='refund' AND a.entity_id=$2) AS audit_count
            FROM hms.refunds r
            JOIN hms.payments p ON p.organization_id=r.organization_id AND p.id=r.payment_id
            JOIN hms.invoices i ON i.organization_id=r.organization_id AND i.id=r.invoice_id
            WHERE r.organization_id=$1 AND r.id=$2
          `, [organizationA, refundId]);
          assert.equal(result.rowCount, 1);
          return result.rows[0];
        };

        const beforeDeniedApproval = await snapshot();
        const deniedApproval = await readResponse(await invokePost(route, ['refunds', refundId, 'actions', 'approve'], requesterAuthId, {}));
        assert.equal(deniedApproval.status, 403);
        assert.equal(deniedApproval.body.success, false);
        assert.equal(deniedApproval.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), beforeDeniedApproval, 'missing approval permission must not change refund, payment, invoice, or audit state');

        const crossOrganization = await readResponse(await invokePost(route, ['refunds', refundId, 'actions', 'approve'], orgBAuthId, {}));
        assert.equal(crossOrganization.status, 404);
        assert.equal(crossOrganization.body.success, false);
        assert.equal(crossOrganization.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), beforeDeniedApproval, 'a separately authorized Organization B reviewer must not mutate Organization A data');

        const approved = await readResponse(await invokePost(route, ['refunds', refundId, 'actions', 'approve'], reviewerAuthId, {}));
        assert.equal(approved.status, 201);
        assert.equal(approved.body.success, true);
        assert.equal(approved.body.data.status, 'approved');

        const beforeDeniedProcessing = await snapshot();
        const deniedProcessing = await readResponse(await invokePost(route, ['refunds', refundId, 'actions', 'process'], reviewerAuthId, {}));
        assert.equal(deniedProcessing.status, 403);
        assert.equal(deniedProcessing.body.success, false);
        assert.equal(deniedProcessing.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), beforeDeniedProcessing, 'missing process permission must leave all workflow and audit state unchanged');

        const processed = await readResponse(await invokePost(route, ['refunds', refundId, 'actions', 'process'], processorAuthId, {}));
        assert.equal(processed.status, 201);
        assert.equal(processed.body.success, true);
        assert.equal(processed.body.data.status, 'processed');

        const rejectedRequest = await readResponse(await invokePost(route, ['payments', payment.id, 'refunds'], requesterAuthId, {
          invoiceId: invoice.id, amount: '2.00', reason: 'Synthetic refund rejection branch',
        }, { 'Idempotency-Key': `refund-api-${id()}` }));
        assert.equal(rejectedRequest.status, 201);
        const rejectedId = rejectedRequest.body.data.id;
        const rejected = await readResponse(await invokePost(route, ['refunds', rejectedId, 'actions', 'reject'], reviewerAuthId, {
          reason: 'Synthetic test rejection',
        }));
        assert.equal(rejected.status, 201);
        assert.equal(rejected.body.data.status, 'rejected');

        const persisted = await client.query(`
          SELECT r.status AS refund_status, p.status AS payment_status,
                 i.status AS invoice_status, i.paid_amount::text AS paid_amount,
                 i.balance_amount::text AS balance_amount,
                 (SELECT count(*)::int FROM hms.audit_logs a
                  WHERE a.organization_id=$1 AND a.entity_type='refund'
                    AND a.entity_id IN ($2,$3)) AS audit_count
          FROM hms.refunds r
          JOIN hms.payments p ON p.organization_id=r.organization_id AND p.id=r.payment_id
          JOIN hms.invoices i ON i.organization_id=r.organization_id AND i.id=r.invoice_id
          WHERE r.organization_id=$1 AND r.id=$2
        `, [organizationA, refundId, rejectedId]);
        assert.deepEqual(persisted.rows[0], {
          refund_status: 'processed',
          payment_status: 'completed',
          invoice_status: 'partially_paid',
          paid_amount: '15.00',
          balance_amount: '5.00',
          audit_count: 5,
        });
        const auditEvents = await client.query(`
          SELECT entity_id,action,new_values->>'status' AS status
          FROM hms.audit_logs
          WHERE organization_id=$1 AND entity_type='refund' AND entity_id IN ($2,$3)
          ORDER BY action,entity_id
        `, [organizationA, refundId, rejectedId]);
        assert.deepEqual(auditEvents.rows.map((row) => `${row.entity_id}:${row.action}:${row.status}`).sort(), [
          `${refundId}:billing.refund.approved:approved`,
          `${refundId}:billing.refund.processed:processed`,
          `${refundId}:billing.refund.requested:requested`,
          `${rejectedId}:billing.refund.rejected:rejected`,
          `${rejectedId}:billing.refund.requested:requested`,
        ].sort());

        return { finalStatus: persisted.rows[0].refund_status, deniedStatus: deniedApproval.status, crossOrganizationStatus: crossOrganization.status, auditCount: auditEvents.rowCount };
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
    assert.equal(replay.result.finalStatus, 'processed');
    assert.equal(replay.result.deniedStatus, 403);
    assert.equal(replay.result.crossOrganizationStatus, 404);
    assert.equal(replay.result.auditCount, 5);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
