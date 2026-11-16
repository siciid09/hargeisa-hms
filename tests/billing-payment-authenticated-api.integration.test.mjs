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
const requiredPaymentPermissions = ['billing.payments.create', 'billing.payments.allocate'];
const signingKeyId = 'billing-payment-local-integration-key';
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

async function invokePost(route, pathSegments, authUserId, body, idempotencyKey) {
  const token = await signedToken(authUserId);
  const request = new Request(`http://127.0.0.1/api/v1/billing/${pathSegments.join('/')}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
  });
  return route.POST(request, { params: Promise.resolve({ path: pathSegments }) });
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, { organizationId, authUserId, appUserId, staffId, roleId, code, grants }) {
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `bpa-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Payment Actor','active')`,
    [staffId, organizationId, appUserId, `BPA-${staffId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [roleId, organizationId, code, `Synthetic ${code}`],
  );
  if (grants.length) {
    const insertedGrants = await client.query(
      `INSERT INTO hms.role_permissions(role_id,permission_id)
       SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
      [roleId, grants],
    );
    assert.equal(insertedGrants.rowCount, grants.length, 'clean-install replay must register each granted Billing permission');
  }
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
     VALUES($1,$2,true,NULL,NULL)`,
    [appUserId, roleId],
  );
}

test('Billing payment API verifies JWT/RBAC, persists allocation, and isolates organizations', {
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

      const permissionCatalog = await client.query(
        'SELECT code FROM hms.permissions WHERE code=ANY($1::text[]) ORDER BY code',
        [requiredPaymentPermissions],
      );
      assert.deepEqual(
        permissionCatalog.rows.map((row) => row.code),
        [...requiredPaymentPermissions].sort(),
        'clean-install replay must register both Billing payment permission definitions',
      );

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
        const authorizedUser = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const noCreateUser = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const noAllocateUser = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const organizationBUser = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const organizationAName = `Synthetic Billing Payment A ${organizationA}`;
        const organizationBName = `Synthetic Billing Payment B ${organizationB}`;

        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2),($3,$4)', [
          organizationA, organizationAName, organizationB, organizationBName,
        ]);
        await createIdentity(client, {
          organizationId: organizationA, ...authorizedUser, code: `payment-authorized-${id()}`,
          grants: requiredPaymentPermissions,
        });
        await createIdentity(client, {
          organizationId: organizationA, ...noCreateUser, code: `payment-no-create-${id()}`, grants: [],
        });
        await createIdentity(client, {
          organizationId: organizationA, ...noAllocateUser, code: `payment-no-allocate-${id()}`,
          grants: ['billing.payments.create'],
        });
        await createIdentity(client, {
          organizationId: organizationB, ...organizationBUser, code: `payment-other-org-${id()}`,
          grants: ['billing.payments.allocate'],
        });

        const facilityId = id();
        const patientId = id();
        const encounterId = id();
        const chargeId = id();
        const auth = {
          userId: authorizedUser.authUserId,
          organizationId: organizationA,
          organizationName: organizationAName,
          role: 'synthetic-billing-payment-operator',
          roleName: 'Synthetic Billing Payment Operator',
        };
        await client.query(
          'INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES($1,$2,$3,$4,true)',
          [facilityId, organizationA, `BPA-${facilityId.slice(0, 8)}`, 'Synthetic Billing Payment Facility'],
        );
        await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,status,metadata)
          VALUES($1,$2,$3,'Synthetic Billing Payment Patient','active','{}'::jsonb)`, [
          patientId, organizationA, `BPA-MRN-${patientId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
          VALUES($1,$2,$3,$4,'outpatient','completed','{}'::jsonb)`, [
          encounterId, facilityId, patientId, `BPA-ENC-${encounterId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.charge_catalog(id,organization_id,code,name,category,default_price,taxable,active,metadata)
          VALUES($1,$2,$3,'Synthetic payment test charge','test',0,false,true,'{}'::jsonb)`, [
          chargeId, organizationA, `BPA-${chargeId.slice(0, 8)}`,
        ]);
        const priceList = await client.query(`INSERT INTO hms.price_lists(organization_id,name,currency,effective_from,active,created_by_user_id)
          VALUES($1,'Synthetic payment test price list','USD',CURRENT_DATE,true,$2) RETURNING id`, [
          organizationA, authorizedUser.appUserId,
        ]);
        await client.query(`INSERT INTO hms.price_list_items(organization_id,price_list_id,charge_id,price,created_by_user_id)
          VALUES($1,$2,$3,'20.00',$4)`, [organizationA, priceList.rows[0].id, chargeId, authorizedUser.appUserId]);

        const charge = await billing.createCharge(auth, {
          patientId, encounterId, serviceId: chargeId,
          description: 'Synthetic authenticated payment integration charge', quantity: '1.000',
        }, `charge-${id()}`);
        const invoice = await billing.createInvoice(auth, { patientId, encounterId }, `invoice-${id()}`);
        await billing.addInvoiceItem(auth, invoice.id, { chargeId: charge.id });
        const issuedInvoice = await billing.invoiceAction(auth, invoice.id, 'issue', {});
        assert.equal(issuedInvoice.status, 'issued');
        assert.equal(issuedInvoice.balance_amount, '20.00');

        const snapshot = async () => {
          const payments = await client.query(`SELECT id,patient_id,invoice_id,status,amount::text,received_by_user_id,created_by_user_id
              FROM hms.payments WHERE organization_id=$1 ORDER BY id`, [organizationA]);
          const allocations = await client.query(`SELECT id,payment_id,invoice_id,amount::text FROM hms.payment_allocations
              WHERE organization_id=$1 ORDER BY id`, [organizationA]);
          const invoiceState = await client.query(`SELECT status,total_amount::text,paid_amount::text,balance_amount::text
              FROM hms.invoices WHERE organization_id=$1 AND id=$2`, [organizationA, invoice.id]);
          const paymentAudits = await client.query(`SELECT action,entity_type,entity_id,new_values FROM hms.audit_logs
              WHERE organization_id=$1 AND action IN ('billing.payment.created','billing.payment.allocated')
              ORDER BY action,entity_id`, [organizationA]);
          return {
            payments: payments.rows,
            allocations: allocations.rows,
            invoice: invoiceState.rows[0],
            audits: paymentAudits.rows,
          };
        };

        const createBody = {
          patientId, invoiceId: invoice.id, amount: '20.00', currency: 'USD', paymentMethod: 'cash',
        };
        const beforeDeniedCreate = await snapshot();
        const deniedCreate = await readResponse(await invokePost(
          route, ['payments'], noCreateUser.authUserId, createBody, `payment-api-${id()}`,
        ));
        assert.equal(deniedCreate.status, 403);
        assert.equal(deniedCreate.body.success, false);
        assert.equal(deniedCreate.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), beforeDeniedCreate, 'missing create permission must not mutate payment, invoice, allocation, or audit state');

        const created = await readResponse(await invokePost(
          route, ['payments'], authorizedUser.authUserId, createBody, `payment-api-${id()}`,
        ));
        assert.equal(created.status, 201);
        assert.equal(created.body.success, true);
        assert.equal(created.body.data.status, 'completed');
        assert.equal(created.body.data.organization_id, organizationA);
        assert.equal(created.body.data.patient_id, patientId);
        assert.equal(created.body.data.invoice_id, invoice.id);
        const paymentId = created.body.data.id;

        const createdPersisted = await client.query(`SELECT id,organization_id,patient_id,invoice_id,status,amount::text,
            received_by_user_id,created_by_user_id
          FROM hms.payments WHERE organization_id=$1 AND id=$2`, [organizationA, paymentId]);
        assert.equal(createdPersisted.rowCount, 1);
        assert.equal(createdPersisted.rows[0].status, 'completed');
        assert.equal(createdPersisted.rows[0].amount, '20.00');
        assert.equal(createdPersisted.rows[0].received_by_user_id, authorizedUser.appUserId);
        assert.equal(createdPersisted.rows[0].created_by_user_id, authorizedUser.appUserId);
        const creationAudit = await client.query(`SELECT action,entity_type,entity_id
          FROM hms.audit_logs WHERE organization_id=$1 AND action='billing.payment.created'
            AND entity_type='payment' AND entity_id=$2`, [organizationA, paymentId]);
        assert.equal(creationAudit.rowCount, 1);
        assert.deepEqual(await client.query(`SELECT status,paid_amount::text,balance_amount::text FROM hms.invoices
          WHERE organization_id=$1 AND id=$2`, [organizationA, invoice.id]).then((result) => result.rows[0]), {
          status: 'issued', paid_amount: '0.00', balance_amount: '20.00',
        }, 'receiving a payment does not allocate it to the invoice');

        const allocationBody = { invoiceId: invoice.id, amount: '20.00' };
        const beforeDeniedAllocation = await snapshot();
        const deniedAllocation = await readResponse(await invokePost(
          route, ['payments', paymentId, 'allocations'], noAllocateUser.authUserId,
          allocationBody, `allocation-api-${id()}`,
        ));
        assert.equal(deniedAllocation.status, 403);
        assert.equal(deniedAllocation.body.success, false);
        assert.equal(deniedAllocation.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), beforeDeniedAllocation, 'missing allocate permission must leave payment, allocation, invoice, and audit state unchanged');

        const beforeCrossOrganization = await snapshot();
        const crossOrganization = await readResponse(await invokePost(
          route, ['payments', paymentId, 'allocations'], organizationBUser.authUserId,
          allocationBody, `allocation-api-${id()}`,
        ));
        assert.equal(crossOrganization.status, 404);
        assert.equal(crossOrganization.body.success, false);
        assert.equal(crossOrganization.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), beforeCrossOrganization, 'authorized Organization B user must not mutate Organization A payment, invoice, allocation, or audit state');

        const allocated = await readResponse(await invokePost(
          route, ['payments', paymentId, 'allocations'], authorizedUser.authUserId,
          allocationBody, `allocation-api-${id()}`,
        ));
        assert.equal(allocated.status, 201);
        assert.equal(allocated.body.success, true);
        assert.equal(allocated.body.data.replayed, false);
        assert.equal(allocated.body.data.allocation.payment_id, paymentId);
        assert.equal(allocated.body.data.allocation.invoice_id, invoice.id);
        assert.equal(allocated.body.data.allocation.amount, '20.00');
        assert.equal(allocated.body.data.invoice.status, 'paid');
        assert.equal(allocated.body.data.invoice.paid_amount, '20.00');
        assert.equal(allocated.body.data.invoice.balance_amount, '0.00');

        const allocationPersisted = await client.query(`SELECT a.id,a.organization_id,a.payment_id,a.invoice_id,a.amount::text,
            i.status AS invoice_status,i.paid_amount::text,i.balance_amount::text
          FROM hms.payment_allocations a
          JOIN hms.invoices i ON i.organization_id=a.organization_id AND i.id=a.invoice_id
          WHERE a.organization_id=$1 AND a.payment_id=$2`, [organizationA, paymentId]);
        assert.equal(allocationPersisted.rowCount, 1);
        assert.deepEqual(allocationPersisted.rows[0], {
          id: allocated.body.data.allocation.id,
          organization_id: organizationA,
          payment_id: paymentId,
          invoice_id: invoice.id,
          amount: '20.00',
          invoice_status: 'paid',
          paid_amount: '20.00',
          balance_amount: '0.00',
        });
        const workflowAudits = await client.query(`SELECT action,entity_type,entity_id,new_values
          FROM hms.audit_logs WHERE organization_id=$1 AND (
            (action='billing.payment.created' AND entity_type='payment' AND entity_id=$2) OR
            (action='billing.payment.allocated' AND entity_type='payment_allocation' AND entity_id=$3))
          ORDER BY action`, [organizationA, paymentId, allocated.body.data.allocation.id]);
        assert.equal(workflowAudits.rowCount, 2);
        assert.ok(workflowAudits.rows.some((event) => event.action === 'billing.payment.created'
          && event.entity_id === paymentId));
        assert.ok(workflowAudits.rows.some((event) => event.action === 'billing.payment.allocated'
          && event.entity_id === allocated.body.data.allocation.id
          && event.new_values.invoiceStatus === 'paid'));

        return {
          paymentId,
          allocationId: allocated.body.data.allocation.id,
          createDeniedStatus: deniedCreate.status,
          allocateDeniedStatus: deniedAllocation.status,
          crossOrganizationStatus: crossOrganization.status,
          invoiceStatus: allocationPersisted.rows[0].invoice_status,
          auditCount: workflowAudits.rowCount,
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
    assert.equal(replay.result.createDeniedStatus, 403);
    assert.equal(replay.result.allocateDeniedStatus, 403);
    assert.equal(replay.result.crossOrganizationStatus, 404);
    assert.equal(replay.result.invoiceStatus, 'paid');
    assert.equal(replay.result.auditCount, 2);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
