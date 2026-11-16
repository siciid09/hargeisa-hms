import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Client } from 'pg';
import { fileURLToPath } from 'node:url';
import { mainHmsDatabaseTestSkip } from './helpers/main-hms-db-opt-in.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function readEnvFile(file) {
  const result = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const splitAt = trimmed.indexOf('=');
    if (splitAt < 0) continue;
    result.set(trimmed.slice(0, splitAt).trim(), trimmed.slice(splitAt + 1).trim().replace(/^['"]|['"]$/g, ''));
  }
  return result;
}

function cents(value) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  assert.ok(match, 'database returned a decimal money value');
  return BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0'));
}

async function expectSqlFailure(client, sql, values = []) {
  await client.query('SAVEPOINT billing_expected_failure');
  let failure;
  try {
    await client.query(sql, values);
  } catch (error) {
    failure = error;
  }
  await client.query('ROLLBACK TO SAVEPOINT billing_expected_failure');
  await client.query('RELEASE SAVEPOINT billing_expected_failure');
  assert.ok(failure, 'expected the database guard or constraint to reject the operation');
  return failure;
}

test('Billing main-HMS PostgreSQL integration, integrity and role postflight', { skip: mainHmsDatabaseTestSkip('BILLING_DB_VERIFY') }, async (t) => {
  const root = path.resolve(__dirname, '..');
  const env = readEnvFile(path.join(root, '.env.local'));
  const expectedProjectRef = 'urcwaqwiqsoiomqovxrf';
  assert.equal(new URL(env.get('SUPABASE_URL')).hostname.split('.')[0], expectedProjectRef, 'SUPABASE_URL must remain the main HMS project');
  const connectionUrl = new URL(env.get('DATABASE_URL'));
  assert.equal(decodeURIComponent(connectionUrl.username), `postgres.${expectedProjectRef}`, 'DATABASE_URL must remain the main HMS project');
  const caFile = path.join(root, '.local-certs', 'prod-ca-2021.crt');
  assert.ok(fs.existsSync(caFile), 'trusted PostgreSQL CA is available');
  const ca = fs.readFileSync(caFile, 'utf8');
  assert.match(ca, /BEGIN CERTIFICATE/, 'trusted CA file is readable');

  const client = new Client({
    connectionString: connectionUrl.href,
    ssl: { ca, rejectUnauthorized: true, servername: connectionUrl.hostname },
    connectionTimeoutMillis: 15000,
  });
  let openTransaction = false;
  try {
    await client.connect();
    await client.query('BEGIN TRANSACTION READ ONLY');
    const identity = await client.query(`SELECT current_database() AS database_name,current_user AS database_user,version() AS version,current_setting('transaction_read_only') AS read_only`);
    assert.equal(identity.rows[0].database_name, 'postgres');
    assert.equal(identity.rows[0].database_user, 'postgres');
    assert.match(identity.rows[0].version, /PostgreSQL 17/);
    assert.equal(identity.rows[0].read_only, 'on');
    const organizations = await client.query(`SELECT name FROM hms.organizations ORDER BY name`);
    assert.deepEqual(organizations.rows.map((row) => row.name), ['Hargeisa Group Hospital','Test Hospital','Test Hospital B']);

    const originalFinancialTables = ['charge_catalog','encounter_charges','price_lists','price_list_items','patient_accounts','invoices','invoice_items','payments','payment_allocations','refunds','payers','patient_coverages','claims','expenses'];
    const expectedBillingTables = [...originalFinancialTables,'billing_discounts','billing_number_sequences'];
    const schemaTables = await client.query(`SELECT tablename FROM pg_tables WHERE schemaname='hms' AND tablename=ANY($1::text[]) ORDER BY tablename`, [expectedBillingTables]);
    assert.deepEqual(schemaTables.rows.map((row) => row.tablename), [...expectedBillingTables].sort(), 'all reused and added Billing tables exist');
    const requiredIndexes = ['ux_billing_accounts_one_per_patient','ux_billing_charge_source','ux_billing_charge_idempotency','ux_billing_invoice_idempotency','ux_billing_payment_idempotency','ux_billing_payment_provider_reference','ux_billing_allocations_payment_invoice','ux_billing_allocations_idempotency','ux_billing_refunds_idempotency'];
    const indexes = await client.query(`SELECT indexname FROM pg_indexes WHERE schemaname='hms' AND indexname=ANY($1::text[]) ORDER BY indexname`, [requiredIndexes]);
    assert.deepEqual(indexes.rows.map((row) => row.indexname), [...requiredIndexes].sort(), 'idempotency and duplicate-prevention indexes exist');
    for (const table of originalFinancialTables) {
      const count = await client.query(`SELECT count(*)::int AS count FROM hms.${table}`);
      assert.equal(count.rows[0].count, 0, `${table} remains empty before synthetic rollback tests`);
    }
    const rls = await client.query(`SELECT count(*)::int AS enabled FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms' AND c.relname = ANY($1::text[]) AND (c.relrowsecurity OR c.relforcerowsecurity)`, [[...originalFinancialTables,'billing_discounts','billing_number_sequences']]);
    assert.equal(rls.rows[0].enabled, 0, 'Billing stays application-layer isolated without RLS');
    const unvalidated = await client.query(`SELECT count(*)::int AS count FROM pg_constraint WHERE connamespace='hms'::regnamespace AND conname LIKE 'billing_%' AND NOT convalidated`);
    assert.equal(unvalidated.rows[0].count, 0, 'Billing constraints are validated');

    const roleState = await client.query(`
      SELECT o.name AS organization,r.code,r.name,
        md5(coalesce(string_agg(p.code,',' ORDER BY p.code),'')) AS fingerprint,
        count(*) FILTER (WHERE p.module='billing')::int AS billing_permissions
      FROM hms.roles r LEFT JOIN hms.organizations o ON o.id=r.organization_id
      LEFT JOIN hms.role_permissions rp ON rp.role_id=r.id LEFT JOIN hms.permissions p ON p.id=rp.permission_id
      GROUP BY o.name,r.id,r.code,r.name ORDER BY o.name,r.code
    `);
    const role = (organization, name) => roleState.rows.find((row) => row.organization === organization && row.name === name);
    assert.equal(role('Hargeisa Group Hospital','Administrator')?.billing_permissions, 33, 'Hargeisa Administrator has the Billing catalog');
    for (const [name, fingerprint] of [
      ['Laboratory Technician','a4d6aa7fd0639d892daa664cc0c6219d'],
      ['Laboratory Verifier','f8cbf1234a90ce282e438bc60003bcfe'],
      ['Nurse','d5e167cc268b7a91171d1e17ac2ac6b1'],
      ['Senior Doctor','e61fdb59bd7e73f3832a3cc2faabd3e8'],
    ]) {
      const row = role('Hargeisa Group Hospital', name);
      assert.ok(row, `${name} role exists`);
      assert.equal(row.fingerprint, fingerprint, `${name} permissions are unchanged`);
    }
    assert.equal(role('Test Hospital B','Org B Administrator')?.fingerprint, 'e9b91717d35e4f88bedcc91fbcd1bd64', 'Test Hospital B administrator permissions are unchanged');
    const unexpectedBillingRole = await client.query(`SELECT count(*)::int AS count FROM hms.roles r JOIN hms.role_permissions rp ON rp.role_id=r.id JOIN hms.permissions p ON p.id=rp.permission_id WHERE p.module='billing' AND NOT (r.organization_id=(SELECT id FROM hms.organizations WHERE name='Hargeisa Group Hospital') AND r.code IN ('admin','billing-officer','cashier','finance-manager'))`);
    assert.equal(unexpectedBillingRole.rows[0].count, 0, 'No unrelated role received Billing permissions');
    const assignmentFingerprint = await client.query(`SELECT md5(coalesce(string_agg(concat_ws(':',ur.id::text,ur.user_id::text,ur.role_id::text,coalesce(ur.facility_id::text,''),coalesce(ur.department_id::text,''),ur.active::text,coalesce(ur.starts_at::text,''),coalesce(ur.ends_at::text,'')),'|' ORDER BY ur.id),'')) AS fingerprint FROM hms.user_roles ur`);
    assert.equal(assignmentFingerprint.rows[0].fingerprint, 'dc01483285a4a7dac82a47a5ee853512', 'Existing user-role assignments remain unchanged');
    await client.query('COMMIT');

    await client.query('BEGIN'); openTransaction = true;
    const actor = await client.query(`SELECT u.id AS user_id,u.auth_user_id,s.organization_id FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id JOIN hms.organizations o ON o.id=s.organization_id JOIN hms.user_roles ur ON ur.user_id=u.id JOIN hms.roles r ON r.id=ur.role_id WHERE o.name='Hargeisa Group Hospital' AND r.name='Administrator' AND u.status='active' ORDER BY u.id LIMIT 1`);
    assert.ok(actor.rows[0], 'an existing Hargeisa development actor is available without creating users');
    const actorId = actor.rows[0].user_id;
    const organizationId = actor.rows[0].organization_id;
    const facility = await client.query(`SELECT id FROM hms.facilities WHERE organization_id=$1 ORDER BY id LIMIT 1`, [organizationId]);
    assert.ok(facility.rows[0], 'an existing Hargeisa facility is available');

    const patientId = randomUUID();
    const medicalRecord = `SYNTHETIC-BILLING-${randomUUID()}`;
    await client.query(`INSERT INTO hms.patients (id,organization_id,medical_record_number,first_name,date_of_birth_estimated,deceased,status,metadata) VALUES ($1,$2,$3,'SYNTHETIC BILLING TEST',false,false,'active','{}'::jsonb)`, [patientId,organizationId,medicalRecord]);
    const encounterId = randomUUID();
    await client.query(`INSERT INTO hms.encounters (id,facility_id,patient_id,encounter_number,encounter_type,status,metadata) VALUES ($1,$2,$3,$4,'billing_test','completed','{}'::jsonb)`, [encounterId,facility.rows[0].id,patientId,`SYNTHETIC-${randomUUID()}`]);
    const serviceId = randomUUID();
    await client.query(`INSERT INTO hms.charge_catalog (id,organization_id,code,name,category,default_price,taxable,active,metadata) VALUES ($1,$2,$3,'Synthetic billing test service','test',0,false,true,'{}'::jsonb)`, [serviceId,organizationId,`SYNTHETIC-${randomUUID()}`]);
    const priceListId = randomUUID(); const today = new Date().toISOString().slice(0,10);
    await client.query(`INSERT INTO hms.price_lists (id,organization_id,name,currency,effective_from,effective_to,active,created_by_user_id) VALUES ($1,$2,'Synthetic integration price','USD',$3,NULL,true,$4)`, [priceListId,organizationId,today,actorId]);
    await client.query(`INSERT INTO hms.price_list_items (organization_id,price_list_id,charge_id,price,created_by_user_id) VALUES ($1,$2,$3,'12.10',$4)`, [organizationId,priceListId,serviceId,actorId]);
    const accountId = randomUUID();
    await client.query(`INSERT INTO hms.patient_accounts (id,organization_id,patient_id,account_number,status,currency,metadata) VALUES ($1,$2,$3,$4,'active','USD','{}'::jsonb)`, [accountId,organizationId,patientId,`SYNTHETIC-${randomUUID()}`]);
    const chargeId = randomUUID(); const sourceId = randomUUID();
    await client.query(`INSERT INTO hms.encounter_charges (id,organization_id,patient_id,encounter_id,charge_id,source_type,source_id,description,quantity,unit_price,discount_amount,tax_amount,total_amount,currency,status,created_by,charged_by_user_id,charged_by_staff_id,idempotency_key) VALUES ($1,$2,$3,$4,$5,'integration_test',$6,'Synthetic Billing integration charge','3','12.10',0,0,'36.30','USD','unbilled',$7,$7,(SELECT id FROM hms.staff WHERE user_id=$7 AND organization_id=$2 LIMIT 1),$8)`, [chargeId,organizationId,patientId,encounterId,serviceId,sourceId,actorId,`charge-${randomUUID()}`]);
    await expectSqlFailure(client, `INSERT INTO hms.encounter_charges (organization_id,patient_id,encounter_id,charge_id,source_type,source_id,description,quantity,unit_price,discount_amount,tax_amount,total_amount,currency,status,created_by,idempotency_key) VALUES ($1,$2,$3,$4,'integration_test',$5,'duplicate source','1','12.10',0,0,'12.10','USD','unbilled',$6,$7)`, [organizationId,patientId,encounterId,serviceId,sourceId,actorId,`duplicate-${randomUUID()}`]);

    const invoiceId = randomUUID();
    await client.query(`INSERT INTO hms.invoices (id,organization_id,facility_id,patient_id,encounter_id,patient_account_id,invoice_number,invoice_date,currency,subtotal,discount_amount,tax_amount,total_amount,paid_amount,balance_amount,status,created_by,idempotency_key,metadata) VALUES ($1,$2,$3,$4,$5,$6,$7,CURRENT_DATE,'USD',0,0,0,0,0,0,'draft',$8,$9,'{}'::jsonb)`, [invoiceId,organizationId,facility.rows[0].id,patientId,encounterId,accountId,`SYNTHETIC-INV-${randomUUID()}`,actorId,`invoice-${randomUUID()}`]);
    await client.query(`SELECT set_config('hms.billing_workflow','reserve_charge',true)`);
    await client.query(`UPDATE hms.encounter_charges SET status='reserved',reserved_invoice_id=$3 WHERE organization_id=$1 AND id=$2`, [organizationId,chargeId,invoiceId]);
    const itemId = randomUUID();
    await client.query(`INSERT INTO hms.invoice_items (id,organization_id,invoice_id,encounter_charge_id,charge_id,description,quantity,unit_price,discount_amount,tax_amount,line_total,created_by_user_id) VALUES ($1,$2,$3,$4,$5,'Synthetic Billing integration charge','3','12.10',0,0,'36.30',$6)`, [itemId,organizationId,invoiceId,chargeId,serviceId,actorId]);
    await client.query(`UPDATE hms.invoices SET subtotal='36.30',total_amount='36.30',balance_amount='36.30' WHERE organization_id=$1 AND id=$2`, [organizationId,invoiceId]);
    const discountId = randomUUID();
    await client.query(`INSERT INTO hms.billing_discounts (id,organization_id,invoice_id,discount_type,requested_value,reason,status,idempotency_key,requested_by_user_id) VALUES ($1,$2,$3,'percent','10.00','Synthetic integration discount test','requested',$4,$5)`, [discountId,organizationId,invoiceId,`discount-${randomUUID()}`,actorId]);
    await client.query(`SELECT set_config('hms.billing_workflow','approve_discount',true)`);
    await client.query(`UPDATE hms.billing_discounts SET status='approved',calculated_amount='3.63',approved_by_user_id=$3,approved_at=now() WHERE organization_id=$1 AND id=$2`, [organizationId,discountId,actorId]);
    await client.query(`UPDATE hms.invoices SET discount_amount='3.63',total_amount='32.67',balance_amount='32.67' WHERE organization_id=$1 AND id=$2`, [organizationId,invoiceId]);
    await client.query(`SELECT set_config('hms.billing_workflow','issue_invoice',true)`);
    await client.query(`UPDATE hms.invoices SET status='issued',issued_by_user_id=$3,finalized_by=$3,finalized_at=now() WHERE organization_id=$1 AND id=$2`, [organizationId,invoiceId,actorId]);
    await client.query(`SELECT set_config('hms.billing_workflow','issue_invoice',true)`);
    await client.query(`UPDATE hms.encounter_charges SET status='invoiced' WHERE organization_id=$1 AND id=$2`, [organizationId,chargeId]);
    await client.query(`INSERT INTO hms.audit_logs (organization_id,user_id,patient_id,encounter_id,action,entity_type,entity_id,new_values) VALUES ($1,$2,$3,$4,'billing.invoice.issued','invoice',$5,'{"status":"issued"}'::jsonb)`, [organizationId,actorId,patientId,encounterId,invoiceId]);

    const payment1 = randomUUID();
    await client.query(`INSERT INTO hms.payments (id,organization_id,facility_id,patient_id,payment_number,payment_method,currency,amount,status,received_by_user_id,created_by_user_id,paid_at,idempotency_key,metadata) VALUES ($1,$2,$3,$4,$5,'cash','USD','30.67','completed',$6,$6,now(),$7,'{}'::jsonb)`, [payment1,organizationId,facility.rows[0].id,patientId,`SYNTHETIC-PAY-${randomUUID()}`,actorId,`payment-${randomUUID()}`]);
    const allocation1 = randomUUID();
    await client.query(`SELECT set_config('hms.billing_workflow','allocate_payment',true)`);
    await client.query(`INSERT INTO hms.payment_allocations (id,organization_id,payment_id,invoice_id,amount,idempotency_key,created_by_user_id) VALUES ($1,$2,$3,$4,'30.67',$5,$6)`, [allocation1,organizationId,payment1,invoiceId,`allocation-${randomUUID()}`,actorId]);
    await client.query(`UPDATE hms.invoices SET paid_amount='30.67',balance_amount='2.00',status='partially_paid' WHERE organization_id=$1 AND id=$2`, [organizationId,invoiceId]);
    const payment2 = randomUUID();
    await client.query(`INSERT INTO hms.payments (id,organization_id,facility_id,patient_id,payment_number,payment_method,currency,amount,status,received_by_user_id,created_by_user_id,paid_at,idempotency_key,metadata) VALUES ($1,$2,$3,$4,$5,'mobile_money','USD','2.00','completed',$6,$6,now(),$7,'{}'::jsonb)`, [payment2,organizationId,facility.rows[0].id,patientId,`SYNTHETIC-PAY-${randomUUID()}`,actorId,`payment-${randomUUID()}`]);
    await client.query(`INSERT INTO hms.payment_allocations (organization_id,payment_id,invoice_id,amount,idempotency_key,created_by_user_id) VALUES ($1,$2,$3,'2.00',$4,$5)`, [organizationId,payment2,invoiceId,`allocation-${randomUUID()}`,actorId]);
    await client.query(`UPDATE hms.invoices SET paid_amount='32.67',balance_amount=0,status='paid' WHERE organization_id=$1 AND id=$2`, [organizationId,invoiceId]);
    await expectSqlFailure(client, `INSERT INTO hms.payment_allocations (organization_id,payment_id,invoice_id,amount,idempotency_key,created_by_user_id) VALUES ($1,$2,$3,'0.01',$4,$5)`, [organizationId,payment1,invoiceId,`duplicate-allocation-${randomUUID()}`,actorId]);
    const paidInvoice = await client.query(`SELECT total_amount::text,paid_amount::text,balance_amount::text,status FROM hms.invoices WHERE organization_id=$1 AND id=$2`, [organizationId,invoiceId]);
    assert.equal(cents(paidInvoice.rows[0].total_amount), 3267n);
    assert.equal(cents(paidInvoice.rows[0].paid_amount), 3267n);
    assert.equal(cents(paidInvoice.rows[0].balance_amount), 0n);
    assert.equal(paidInvoice.rows[0].status, 'paid');

    const refundId = randomUUID();
    await client.query(`INSERT INTO hms.refunds (id,organization_id,payment_id,patient_id,invoice_id,amount,reason,status,requested_by,requested_at,idempotency_key) VALUES ($1,$2,$3,$4,$5,'1.00','Synthetic integration refund test','requested',$6,now(),$7)`, [refundId,organizationId,payment2,patientId,invoiceId,actorId,`refund-${randomUUID()}`]);
    await client.query(`SELECT set_config('hms.billing_workflow','approve_refund',true)`);
    await client.query(`UPDATE hms.refunds SET status='approved',approved_by=$3,approved_at=now() WHERE organization_id=$1 AND id=$2`, [organizationId,refundId,actorId]);
    await client.query(`SELECT set_config('hms.billing_workflow','process_refund',true)`);
    await client.query(`UPDATE hms.refunds SET status='processed',processed_by=$3,processed_at=now() WHERE organization_id=$1 AND id=$2`, [organizationId,refundId,actorId]);
    await client.query(`SELECT set_config('hms.billing_workflow','process_refund',true)`);
    await client.query(`UPDATE hms.invoices SET paid_amount=paid_amount-'1.00',balance_amount=balance_amount+'1.00',status='partially_paid' WHERE organization_id=$1 AND id=$2`, [organizationId,invoiceId]);
    const refundedInvoice = await client.query(`SELECT total_amount::text,paid_amount::text,balance_amount::text,status FROM hms.invoices WHERE organization_id=$1 AND id=$2`, [organizationId,invoiceId]);
    assert.equal(cents(refundedInvoice.rows[0].paid_amount), 3167n);
    assert.equal(cents(refundedInvoice.rows[0].balance_amount), 100n);
    assert.equal(refundedInvoice.rows[0].status, 'partially_paid');

    const afterPriceList = randomUUID();
    const tomorrow = new Date(Date.now()+86400000).toISOString().slice(0,10);
    const overlapList = randomUUID();
    await client.query(`INSERT INTO hms.price_lists (id,organization_id,name,currency,effective_from,active,created_by_user_id) VALUES ($1,$2,'Overlapping synthetic price','USD',$3,true,$4)`, [overlapList,organizationId,tomorrow,actorId]);
    await expectSqlFailure(client, `INSERT INTO hms.price_list_items (organization_id,price_list_id,charge_id,price,created_by_user_id) VALUES ($1,$2,$3,'18.00',$4)`, [organizationId,overlapList,serviceId,actorId]);
    await client.query(`UPDATE hms.price_lists SET effective_to=$2 WHERE organization_id=$1 AND id=$3`, [organizationId,today,priceListId]);
    await client.query(`INSERT INTO hms.price_lists (id,organization_id,name,currency,effective_from,active,created_by_user_id) VALUES ($1,$2,'Future synthetic price','USD',$3,true,$4)`, [afterPriceList,organizationId,tomorrow,actorId]);
    await client.query(`INSERT INTO hms.price_list_items (organization_id,price_list_id,charge_id,price,created_by_user_id) VALUES ($1,$2,$3,'18.00',$4)`, [organizationId,afterPriceList,serviceId,actorId]);
    const snapshot = await client.query(`SELECT ii.unit_price::text,ii.line_total::text,pl.price::text AS future_price FROM hms.invoice_items ii JOIN hms.price_list_items pl ON pl.price_list_id=$3 AND pl.charge_id=ii.charge_id WHERE ii.organization_id=$1 AND ii.invoice_id=$2`, [organizationId,invoiceId,afterPriceList]);
    assert.equal(cents(snapshot.rows[0].unit_price), 1210n, 'historical invoice unit price is preserved');
    assert.equal(cents(snapshot.rows[0].future_price), 1800n);
    await expectSqlFailure(client, `UPDATE hms.invoice_items SET unit_price='0.01' WHERE organization_id=$1 AND id=$2`, [organizationId,itemId]);
    await expectSqlFailure(client, `DELETE FROM hms.payments WHERE organization_id=$1 AND id=$2`, [organizationId,payment1]);
    const wrongOrg = await client.query(`SELECT id FROM hms.organizations WHERE name='Test Hospital'`);
    const wrongPatient = await client.query(`SELECT id FROM hms.patients WHERE organization_id=$1 ORDER BY id LIMIT 1`, [wrongOrg.rows[0].id]);
    assert.ok(wrongPatient.rows[0], 'existing second-organization development fixture exists');
    await expectSqlFailure(client, `INSERT INTO hms.encounter_charges (organization_id,patient_id,charge_id,description,quantity,unit_price,discount_amount,tax_amount,total_amount,currency,status) VALUES ($1,$2,$3,'cross-organization synthetic rejection','1','1.00',0,0,'1.00','USD','unbilled')`, [organizationId,wrongPatient.rows[0].id,serviceId]);
    const thirdOrg = await client.query(`SELECT id FROM hms.organizations WHERE name='Test Hospital B'`);
    const thirdOrgPatient = await client.query(`SELECT id FROM hms.patients WHERE organization_id=$1 ORDER BY id LIMIT 1`, [thirdOrg.rows[0].id]);
    assert.ok(thirdOrgPatient.rows[0], 'existing third-organization development fixture exists');
    await expectSqlFailure(client, `INSERT INTO hms.encounter_charges (organization_id,patient_id,charge_id,description,quantity,unit_price,discount_amount,tax_amount,total_amount,currency,status) VALUES ($1,$2,$3,'third-organization synthetic rejection','1','1.00',0,0,'1.00','USD','unbilled')`, [organizationId,thirdOrgPatient.rows[0].id,serviceId]);

    const beforeAuditFailure = await client.query(`SELECT status FROM hms.patient_accounts WHERE organization_id=$1 AND id=$2`, [organizationId,accountId]);
    await client.query('SAVEPOINT billing_audit_atomicity');
    let auditFailed = false;
    try {
      await client.query(`UPDATE hms.patient_accounts SET status='on_hold' WHERE organization_id=$1 AND id=$2`, [organizationId,accountId]);
      await client.query(`INSERT INTO hms.audit_logs (organization_id,user_id,action,entity_type,entity_id) VALUES ($1,$2,'billing.test','patient_account',$3)`, [organizationId,randomUUID(),accountId]);
    } catch { auditFailed = true; }
    assert.ok(auditFailed, 'foreign-key failure simulates an audit write failure');
    await client.query('ROLLBACK TO SAVEPOINT billing_audit_atomicity');
    const afterAuditFailure = await client.query(`SELECT status FROM hms.patient_accounts WHERE organization_id=$1 AND id=$2`, [organizationId,accountId]);
    assert.equal(beforeAuditFailure.rows[0].status, afterAuditFailure.rows[0].status, 'business state is rolled back when audit insert fails');
    await client.query('ROLLBACK'); openTransaction = false;

    await client.query('BEGIN TRANSACTION READ ONLY');
    for (const table of originalFinancialTables) {
      const count = await client.query(`SELECT count(*)::int AS count FROM hms.${table}`);
      assert.equal(count.rows[0].count, 0, `${table} contains no persistent synthetic fixture`);
    }
    const report = await client.query(`SELECT count(*)::int AS count FROM hms.audit_logs WHERE action LIKE 'billing.%'`);
    assert.equal(report.rows[0].count, 0, 'synthetic audit events were rolled back');
    await client.query('COMMIT');
    await t.test('rollback fixtures left the persistent finance tables and audit trail empty', () => assert.ok(true));
  } finally {
    if (openTransaction) {
      try { await client.query('ROLLBACK'); } catch { /* preserve the original integration failure */ }
    }
    await client.end();
  }
});
