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

test('Billing invoice issuance and payment allocation persist balance changes and audit history', {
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

      // A standalone process imports application database/services only after
      // DATABASE_URL is set to this run's helper-created target.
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
        const priceListId = id();
        const auth = {
          userId: authUserId,
          organizationId,
          organizationName: `Synthetic billing ${organizationId}`,
          role: 'billing-test-operator',
          roleName: 'Synthetic Billing Operator',
        };

        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2)', [organizationId, auth.organizationName]);
        await client.query('INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES($1,$2,$3,$4,true)', [
          facilityId, organizationId, `BI-${facilityId.slice(0, 8)}`, 'Synthetic billing facility',
        ]);
        await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status)
          VALUES($1,$2,$3,'active')`, [appUserId, authUserId, `bi-${appUserId.slice(0, 8)}`]);
        await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
          VALUES($1,$2,$3,$4,'Synthetic','Billing Operator','active')`, [
          staffId, organizationId, appUserId, `BI-${staffId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,status,metadata)
          VALUES($1,$2,$3,'Synthetic Billing Patient','active','{}'::jsonb)`, [
          patientId, organizationId, `BI-MRN-${patientId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
          VALUES($1,$2,$3,$4,'outpatient','completed','{}'::jsonb)`, [
          encounterId, facilityId, patientId, `BI-ENC-${encounterId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.charge_catalog(id,organization_id,code,name,category,default_price,taxable,active,metadata)
          VALUES($1,$2,$3,'Synthetic consultation charge','test',0,false,true,'{}'::jsonb)`, [
          chargeId, organizationId, `BI-${chargeId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.price_lists(id,organization_id,name,currency,effective_from,effective_to,active,created_by_user_id)
          VALUES($1,$2,'Synthetic billing integration price','USD',CURRENT_DATE,NULL,true,$3)`, [
          priceListId, organizationId, appUserId,
        ]);
        await client.query(`INSERT INTO hms.price_list_items(organization_id,price_list_id,charge_id,price,created_by_user_id)
          VALUES($1,$2,$3,'10.00',$4)`, [organizationId, priceListId, chargeId, appUserId]);

        const charge = await billing.createCharge(auth, {
          patientId,
          encounterId,
          serviceId: chargeId,
          description: 'Synthetic billing integration charge',
          quantity: '2.000',
        }, `charge-${id()}`);
        assert.equal(charge.status, 'unbilled');
        assert.equal(charge.total_amount, '20.00');

        const invoice = await billing.createInvoice(auth, {
          patientId,
          encounterId,
          notes: 'Synthetic billing integration fixture only',
        }, `invoice-${id()}`);
        assert.equal(invoice.status, 'draft');
        const account = await client.query(`SELECT status,currency FROM hms.patient_accounts
          WHERE organization_id=$1 AND patient_id=$2`, [organizationId, patientId]);
        assert.deepEqual(account.rows[0], { status: 'active', currency: 'USD' });

        const invoiceItem = await billing.addInvoiceItem(auth, invoice.id, { chargeId: charge.id });
        const issued = await billing.invoiceAction(auth, invoice.id, 'issue', {});
        assert.equal(issued.status, 'issued');
        assert.equal(issued.total_amount, '20.00');
        assert.equal(issued.paid_amount, '0.00');
        assert.equal(issued.balance_amount, '20.00');

        const beforePayment = await client.query(`SELECT total_amount::text,total_amount::text AS total,
          paid_amount::text,balance_amount::text,status FROM hms.invoices
          WHERE organization_id=$1 AND id=$2`, [organizationId, invoice.id]);
        assert.deepEqual(beforePayment.rows[0], {
          total_amount: '20.00', total: '20.00', paid_amount: '0.00', balance_amount: '20.00', status: 'issued',
        });

        const partialPaymentKey = `payment-${id()}`;
        const payment = await billing.createPayment(auth, {
          patientId,
          invoiceId: invoice.id,
          amount: '7.00',
          currency: 'USD',
          paymentMethod: 'cash',
        }, partialPaymentKey);
        const replayedPayment = await billing.createPayment(auth, {
          patientId,
          invoiceId: invoice.id,
          amount: '7.00',
          currency: 'USD',
          paymentMethod: 'cash',
        }, partialPaymentKey);
        assert.equal(payment.status, 'completed');
        assert.equal(replayedPayment.id, payment.id, 'retry with the same payment idempotency key returns the original payment');

        const finalPaymentKey = `payment-${id()}`;
        const finalPayment = await billing.createPayment(auth, {
          patientId,
          invoiceId: invoice.id,
          amount: '25.00',
          currency: 'USD',
          paymentMethod: 'cash',
        }, finalPaymentKey);
        const replayedFinalPayment = await billing.createPayment(auth, {
          patientId,
          invoiceId: invoice.id,
          amount: '25.00',
          currency: 'USD',
          paymentMethod: 'cash',
        }, finalPaymentKey);
        assert.equal(replayedFinalPayment.id, finalPayment.id, 'retry returns the original final-payment record');

        const partialKey = `allocation-${id()}`;
        const partial = await billing.allocatePayment(auth, payment.id, { invoiceId: invoice.id, amount: '7.00' }, partialKey);
        assert.equal(partial.replayed, false);
        assert.equal(partial.invoice.status, 'partially_paid');
        assert.equal(partial.invoice.paid_amount, '7.00');
        assert.equal(partial.invoice.balance_amount, '13.00');
        const partialRetry = await billing.allocatePayment(auth, payment.id, { invoiceId: invoice.id, amount: '7.00' }, partialKey);
        assert.equal(partialRetry.replayed, true);
        assert.equal(partialRetry.allocation.id, partial.allocation.id);

        await assert.rejects(
          billing.allocatePayment(auth, finalPayment.id, { invoiceId: invoice.id, amount: '13.01' }, `allocation-${id()}`),
          /Allocation exceeds invoice balance\./,
          'allocation above the remaining invoice balance is rejected',
        );
        const afterRejectedAllocation = await client.query(`SELECT paid_amount::text,balance_amount::text,status,
          (SELECT count(*)::int FROM hms.payment_allocations WHERE organization_id=$1 AND invoice_id=$2) AS allocations,
          (SELECT count(*)::int FROM hms.audit_logs WHERE organization_id=$1 AND entity_type='payment_allocation'
            AND action='billing.payment.allocated' AND entity_id=$3) AS allocation_audits
          FROM hms.invoices WHERE organization_id=$1 AND id=$2`, [
          organizationId, invoice.id, partial.allocation.id,
        ]);
        assert.deepEqual(afterRejectedAllocation.rows[0], {
          paid_amount: '7.00', balance_amount: '13.00', status: 'partially_paid', allocations: 1, allocation_audits: 1,
        }, 'rejected allocation changes neither invoice state, allocation rows, nor audit history');

        const finalAllocation = await billing.allocatePayment(auth, finalPayment.id, {
          invoiceId: invoice.id,
          amount: '13.00',
        }, `allocation-${id()}`);
        assert.equal(finalAllocation.invoice.status, 'paid');
        assert.equal(finalAllocation.invoice.paid_amount, '20.00');
        assert.equal(finalAllocation.invoice.balance_amount, '0.00');

        const persisted = await client.query(`SELECT
          (SELECT count(*)::int FROM hms.invoices WHERE organization_id=$1 AND id=$2 AND status='paid'
            AND total_amount=20.00 AND paid_amount=20.00 AND balance_amount=0.00) AS invoices,
          (SELECT count(*)::int FROM hms.payments WHERE organization_id=$1 AND id=ANY($3::uuid[])
            AND status='completed') AS payments,
          (SELECT count(*)::int FROM hms.payment_allocations WHERE organization_id=$1 AND invoice_id=$2
            AND payment_id=ANY($3::uuid[]) AND amount IN (7.00,13.00)) AS allocations,
          (SELECT count(*)::int FROM hms.audit_logs WHERE organization_id=$1 AND (
            (action='billing.invoice.created' AND entity_type='invoice' AND entity_id=$2) OR
            (action='billing.invoice.item_added' AND entity_type='invoice_item' AND entity_id=$4) OR
            (action='billing.invoice.issued' AND entity_type='invoice' AND entity_id=$2) OR
            (action='billing.payment.created' AND entity_type='payment' AND entity_id=ANY($3::uuid[])) OR
            (action='billing.payment.allocated' AND entity_type='payment_allocation' AND entity_id=ANY($5::uuid[])))) AS audit_events
          FROM hms.invoices WHERE organization_id=$1 AND id=$2`, [
          organizationId, invoice.id, [payment.id, finalPayment.id], invoiceItem.id,
          [partial.allocation.id, finalAllocation.allocation.id],
        ]);
        assert.deepEqual(persisted.rows[0], { invoices: 1, payments: 2, allocations: 2, audit_events: 7 });

        const audits = await client.query(`SELECT action,entity_type,entity_id,new_values
          FROM hms.audit_logs WHERE organization_id=$1 AND (
            (entity_type='invoice' AND entity_id=$2 AND action IN ('billing.invoice.created','billing.invoice.issued')) OR
            (entity_type='invoice_item' AND entity_id=$3 AND action='billing.invoice.item_added') OR
            (entity_type='payment' AND entity_id=ANY($4::uuid[]) AND action='billing.payment.created') OR
            (entity_type='payment_allocation' AND entity_id=ANY($5::uuid[]) AND action='billing.payment.allocated'))`, [
          organizationId, invoice.id, invoiceItem.id, [payment.id, finalPayment.id],
          [partial.allocation.id, finalAllocation.allocation.id],
        ]);
        assert.equal(audits.rowCount, 7);
        assert.ok(audits.rows.some((event) => event.action === 'billing.invoice.issued'
          && event.new_values.status === 'issued'));
        assert.ok(audits.rows.some((event) => event.action === 'billing.payment.allocated'
          && event.new_values.invoiceStatus === 'partially_paid'));
        assert.ok(audits.rows.some((event) => event.action === 'billing.payment.allocated'
          && event.new_values.invoiceStatus === 'paid'));

        return {
          invoiceId: invoice.id,
          paymentIds: [payment.id, finalPayment.id],
          startingBalance: beforePayment.rows[0].balance_amount,
          finalBalance: finalAllocation.invoice.balance_amount,
          auditCount: audits.rowCount,
        };
      } finally {
        if (pool) await pool.end();
        if (previousPool === undefined) delete globalForDatabase.pgPool;
        else globalForDatabase.pgPool = previousPool;
      }
    } });

    assert.equal(replay.cleaned, true, 'the helper removed the exact disposable database created for this run');
    assert.equal(replay.result.startingBalance, '20.00');
    assert.equal(replay.result.finalBalance, '0.00');
    assert.equal(replay.result.auditCount, 7);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
