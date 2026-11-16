import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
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

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('Unsupported psql directive in the approved schema artifact.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

test('Billing payment refund request, approval, and processing persist balances and audit history', {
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
        const billing = await import('../src/modules/billing/billing.service.ts');
        const organizationId = id();
        const facilityId = id();
        const patientId = id();
        const encounterId = id();
        const authUserId = id();
        const appUserId = id();
        const staffId = id();
        const chargeId = id();
        const auth = {
          userId: authUserId,
          organizationId,
          organizationName: `Synthetic refund ${organizationId}`,
          role: 'billing-refund-test-operator',
          roleName: 'Synthetic Billing Refund Operator',
        };

        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2)', [organizationId, auth.organizationName]);
        await client.query('INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES($1,$2,$3,$4,true)', [
          facilityId, organizationId, `BR-${facilityId.slice(0, 8)}`, 'Synthetic refund facility',
        ]);
        await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status)
          VALUES($1,$2,$3,'active')`, [appUserId, authUserId, `br-${appUserId.slice(0, 8)}`]);
        await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
          VALUES($1,$2,$3,$4,'Synthetic','Billing Operator','active')`, [
          staffId, organizationId, appUserId, `BR-${staffId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,status,metadata)
          VALUES($1,$2,$3,'Synthetic Refund Patient','active','{}'::jsonb)`, [
          patientId, organizationId, `BR-MRN-${patientId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
          VALUES($1,$2,$3,$4,'outpatient','completed','{}'::jsonb)`, [
          encounterId, facilityId, patientId, `BR-ENC-${encounterId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.charge_catalog(id,organization_id,code,name,category,default_price,taxable,active,metadata)
          VALUES($1,$2,$3,'Synthetic consultation charge','test',0,false,true,'{}'::jsonb)`, [
          chargeId, organizationId, `BR-${chargeId.slice(0, 8)}`,
        ]);
        const priceList = await client.query(`INSERT INTO hms.price_lists(organization_id,name,currency,effective_from,active,created_by_user_id)
          VALUES($1,'Synthetic refund price list','USD',CURRENT_DATE,true,$2) RETURNING id`, [organizationId, appUserId]);
        const priceListId = priceList.rows[0].id;
        await client.query(`INSERT INTO hms.price_list_items(organization_id,price_list_id,charge_id,price,created_by_user_id)
          VALUES($1,$2,$3,'20.00',$4)`, [organizationId, priceListId, chargeId, appUserId]);

        const charge = await billing.createCharge(auth, {
          patientId,
          encounterId,
          serviceId: chargeId,
          description: 'Synthetic refund integration charge',
          quantity: '1.000',
        }, `charge-${id()}`);
        const invoice = await billing.createInvoice(auth, { patientId, encounterId }, `invoice-${id()}`);
        await billing.addInvoiceItem(auth, invoice.id, { chargeId: charge.id });
        const issued = await billing.invoiceAction(auth, invoice.id, 'issue', {});
        assert.equal(issued.status, 'issued');
        assert.equal(issued.total_amount, '20.00');

        const payment = await billing.createPayment(auth, {
          patientId,
          invoiceId: invoice.id,
          amount: '20.00',
          currency: 'USD',
          paymentMethod: 'cash',
        }, `payment-${id()}`);
        const allocation = await billing.allocatePayment(auth, payment.id, {
          invoiceId: invoice.id,
          amount: '20.00',
        }, `allocation-${id()}`);
        assert.equal(allocation.invoice.status, 'paid');
        assert.equal(allocation.invoice.paid_amount, '20.00');
        assert.equal(allocation.invoice.balance_amount, '0.00');

        const refundKey = `refund-${id()}`;
        const refund = await billing.requestRefund(auth, payment.id, {
          invoiceId: invoice.id,
          amount: '5.00',
          reason: 'Synthetic refund integration test',
        }, refundKey);
        assert.equal(refund.status, 'requested');
        assert.equal(refund.amount, '5.00');
        const duplicate = await billing.requestRefund(auth, payment.id, {
          invoiceId: invoice.id,
          amount: '5.00',
          reason: 'Synthetic refund integration test',
        }, refundKey);
        assert.equal(duplicate.id, refund.id, 'retry returns the existing refund for its idempotency key');

        const beforeInvalid = await client.query(`
          SELECT
            (SELECT count(*)::int FROM hms.refunds WHERE organization_id=$1 AND payment_id=$2) AS refunds,
            (SELECT count(*)::int FROM hms.audit_logs WHERE organization_id=$1 AND entity_type='refund' AND entity_id=$3) AS audits,
            (SELECT paid_amount::text || ':' || balance_amount::text || ':' || status
             FROM hms.invoices WHERE organization_id=$1 AND id=$4) AS invoice_state
        `, [organizationId, payment.id, refund.id, invoice.id]);
        await assert.rejects(
          billing.requestRefund(auth, payment.id, {
            invoiceId: invoice.id,
            amount: '15.01',
            reason: 'Synthetic over-allocation rejection',
          }, `refund-${id()}`),
          /Refund exceeds the payment amount allocated to this invoice\./,
        );
        await assert.rejects(
          billing.refundAction(auth, refund.id, 'process', {}),
          /Only approved refunds can be processed\./,
        );
        const afterInvalid = await client.query(`
          SELECT
            (SELECT count(*)::int FROM hms.refunds WHERE organization_id=$1 AND payment_id=$2) AS refunds,
            (SELECT count(*)::int FROM hms.audit_logs WHERE organization_id=$1 AND entity_type='refund' AND entity_id=$3) AS audits,
            (SELECT paid_amount::text || ':' || balance_amount::text || ':' || status
             FROM hms.invoices WHERE organization_id=$1 AND id=$4) AS invoice_state
        `, [organizationId, payment.id, refund.id, invoice.id]);
        assert.deepEqual(afterInvalid.rows[0], beforeInvalid.rows[0], 'rejected refund requests do not change refund rows, audit history, or invoice balance');

        const approved = await billing.refundAction(auth, refund.id, 'approve', {});
        assert.equal(approved.status, 'approved');
        const processed = await billing.refundAction(auth, refund.id, 'process', {});
        assert.equal(processed.status, 'processed');

        const persisted = await client.query(`
          SELECT r.status,r.amount::text,r.invoice_id,r.payment_id,r.patient_id,
                 r.requested_by,r.approved_by,r.processed_by,
                 i.total_amount::text,i.paid_amount::text,i.balance_amount::text,i.status AS invoice_status,
                 p.amount::text AS payment_amount,p.status AS payment_status,
                 (SELECT coalesce(sum(pa.amount),0)::text FROM hms.payment_allocations pa
                  WHERE pa.organization_id=$1 AND pa.payment_id=p.id AND pa.invoice_id=i.id) AS allocated,
                 (SELECT count(*)::int FROM hms.audit_logs a WHERE a.organization_id=$1 AND a.entity_type='refund'
                  AND a.entity_id=r.id AND a.action IN ('billing.refund.requested','billing.refund.approved','billing.refund.processed')) AS refund_audits
          FROM hms.refunds r
          JOIN hms.invoices i ON i.organization_id=r.organization_id AND i.id=r.invoice_id
          JOIN hms.payments p ON p.organization_id=r.organization_id AND p.id=r.payment_id
          WHERE r.organization_id=$1 AND r.id=$2
        `, [organizationId, refund.id]);
        assert.equal(persisted.rowCount, 1);
        assert.deepEqual(persisted.rows[0], {
          status: 'processed',
          amount: '5.00',
          invoice_id: invoice.id,
          payment_id: payment.id,
          patient_id: patientId,
          requested_by: appUserId,
          approved_by: appUserId,
          processed_by: appUserId,
          total_amount: '20.00',
          paid_amount: '15.00',
          balance_amount: '5.00',
          invoice_status: 'partially_paid',
          payment_amount: '20.00',
          payment_status: 'completed',
          allocated: '20.00',
          refund_audits: 3,
        });
        const auditEvents = await client.query(`
          SELECT action,new_values->>'status' AS status
          FROM hms.audit_logs
          WHERE organization_id=$1 AND entity_type='refund' AND entity_id=$2
        `, [organizationId, refund.id]);
        const auditKeys = auditEvents.rows.map((event) => `${event.action}:${event.status}`).sort();
        assert.deepEqual(auditKeys, [
          'billing.refund.approved:approved',
          'billing.refund.processed:processed',
          'billing.refund.requested:requested',
        ]);

        return {
          refundId: refund.id,
          finalRefundStatus: persisted.rows[0].status,
          finalInvoiceBalance: persisted.rows[0].balance_amount,
          auditCount: auditEvents.rowCount,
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
    assert.equal(replay.result.finalRefundStatus, 'processed');
    assert.equal(replay.result.finalInvoiceBalance, '5.00');
    assert.equal(replay.result.auditCount, 3);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
