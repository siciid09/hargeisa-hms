import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Client } from 'pg';
import { fileURLToPath } from 'node:url';
import { mainHmsDatabaseTestSkip } from './helpers/main-hms-db-opt-in.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function envFile(file) {
  const values = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const row = line.trim();
    if (!row || row.startsWith('#')) continue;
    const split = row.indexOf('=');
    if (split < 0) continue;
    values.set(row.slice(0, split).trim(), row.slice(split + 1).trim().replace(/^['"]|['"]$/g, ''));
  }
  return values;
}

async function expectFailure(client, sql, values = []) {
  await client.query('SAVEPOINT insurance_expected_failure');
  let failure;
  try { await client.query(sql, values); } catch (error) { failure = error; }
  await client.query('ROLLBACK TO SAVEPOINT insurance_expected_failure');
  await client.query('RELEASE SAVEPOINT insurance_expected_failure');
  assert.ok(failure, 'database constraints or workflow guards rejected the operation');
  return failure;
}

test('Insurance main-HMS schema, RBAC, lifecycle guards and rollback-only workflows', {
  skip: mainHmsDatabaseTestSkip('INSURANCE_DB_VERIFY'),
}, async (t) => {
  const env = envFile(path.join(root, '.env.local'));
  const expectedRef = 'urcwaqwiqsoiomqovxrf';
  assert.equal(new URL(env.get('SUPABASE_URL')).hostname.split('.')[0], expectedRef, 'Supabase URL remains the main HMS project');
  const url = new URL(env.get('DATABASE_URL'));
  assert.equal(decodeURIComponent(url.username), `postgres.${expectedRef}`, 'DATABASE_URL remains the main HMS project');
  const caPath = path.join(root, '.local-certs', 'prod-ca-2021.crt');
  assert.ok(fs.existsSync(caPath), 'trusted Supabase PostgreSQL CA exists');
  const ca = fs.readFileSync(caPath, 'utf8');
  assert.match(ca, /BEGIN CERTIFICATE/, 'trusted CA is readable');

  const client = new Client({
    connectionString: url.href,
    ssl: { ca, rejectUnauthorized: true, servername: url.hostname },
    connectionTimeoutMillis: 15000,
  });
  let inTransaction = false;
  let baselineGuardTriggerCount = 0;
  const insuranceTables = ['payers', 'patient_coverages', 'claims', 'insurance_eligibility_checks', 'insurance_claim_items', 'insurance_number_sequences'];
  const financeTables = ['charge_catalog', 'encounter_charges', 'price_lists', 'price_list_items', 'patient_accounts', 'invoices', 'invoice_items', 'payments', 'payment_allocations', 'refunds', 'billing_discounts'];
  try {
    await client.connect();

    await client.query('BEGIN TRANSACTION READ ONLY');
    const identity = await client.query(`SELECT current_database() AS database_name,current_user AS database_user,version() AS version,current_setting('transaction_read_only') AS read_only`);
    assert.equal(identity.rows[0].database_name, 'postgres');
    assert.equal(identity.rows[0].database_user, 'postgres');
    assert.match(identity.rows[0].version, /PostgreSQL 17/);
    assert.equal(identity.rows[0].read_only, 'on');
    const orgs = await client.query(`SELECT name FROM hms.organizations ORDER BY name`);
    assert.deepEqual(orgs.rows.map((row) => row.name), ['Hargeisa Group Hospital', 'Test Hospital', 'Test Hospital B']);
    const existing = {};
    for (const table of insuranceTables) {
      const result = await client.query(`SELECT organization_id::text, count(*)::int AS count FROM hms.${table} GROUP BY organization_id ORDER BY organization_id`);
      existing[table] = result.rows;
      const total = await client.query(`SELECT count(*)::int AS count FROM hms.${table}`);
      assert.equal(total.rows[0].count, 0, `${table} is empty before rollback-only synthetic workflow tests`);
    }
    for (const table of financeTables) {
      const total = await client.query(`SELECT count(*)::int AS count FROM hms.${table}`);
      assert.equal(total.rows[0].count, 0, `Billing/Payments table ${table} remains empty`);
    }
    const statusIssues = await client.query(`
      SELECT
        (SELECT count(*) FROM hms.patient_coverages WHERE status NOT IN ('active','inactive','expired','cancelled') OR (valid_from IS NOT NULL AND valid_to IS NOT NULL AND valid_from>valid_to)) +
        (SELECT count(*) FROM hms.claims WHERE status NOT IN ('draft','ready','submitted','accepted','rejected','partially_approved','approved','paid','cancelled') OR claimed_amount<0 OR coalesce(approved_amount,0)>claimed_amount) AS issues
    `);
    assert.equal(statusIssues.rows[0].issues, '0', 'no invalid Insurance status, date, or amount data exists');
    const rls = await client.query(`SELECT count(*)::int AS count FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms' AND c.relname=ANY($1::text[]) AND (c.relrowsecurity OR c.relforcerowsecurity)`, [insuranceTables]);
    assert.equal(rls.rows[0].count, 0, 'Insurance remains application-layer isolated with RLS disabled');
    const installedGuards = await client.query(`SELECT count(*)::int AS count FROM pg_trigger WHERE NOT tgisinternal AND tgname=ANY($1::text[])`, [['insurance_provider_workflow_guard','insurance_policy_workflow_guard','insurance_eligibility_immutable','insurance_claim_workflow_guard','insurance_claim_item_workflow_guard']]);
    baselineGuardTriggerCount = installedGuards.rows[0].count;
    assert.equal(baselineGuardTriggerCount, 5, 'all Insurance lifecycle guards are installed');
    const badConstraints = await client.query(`SELECT count(*)::int AS count FROM pg_constraint WHERE connamespace='hms'::regnamespace AND (conrelid::regclass::text LIKE 'hms.insurance_%' OR conname IN ('payers_code_nonempty_check','patient_coverages_payer_org_fk','patient_coverages_patient_org_fk','patient_coverages_status_check','patient_coverages_dates_check','patient_coverages_percent_check','claims_patient_org_fk','claims_coverage_patient_org_fk','claims_invoice_patient_org_fk','claims_status_check','claims_amounts_check')) AND NOT convalidated`);
    assert.equal(badConstraints.rows[0].count, 0, 'Insurance constraints are validated');

    const roleRows = await client.query(`
      SELECT o.name AS organization,r.code,r.name,
        md5(coalesce(string_agg(DISTINCT p.code,E'\\n' ORDER BY p.code),'')) AS fingerprint,
        count(*) FILTER (WHERE p.module='insurance')::int AS insurance_permissions
      FROM hms.roles r LEFT JOIN hms.organizations o ON o.id=r.organization_id
      LEFT JOIN hms.role_permissions rp ON rp.role_id=r.id LEFT JOIN hms.permissions p ON p.id=rp.permission_id
      GROUP BY o.name,r.id,r.code,r.name ORDER BY o.name,r.code
    `);
    const role = (organization, name) => roleRows.rows.find((row) => row.organization === organization && row.name === name);
    assert.equal(role('Hargeisa Group Hospital', 'Administrator')?.insurance_permissions, 19);
    assert.equal(role('Hargeisa Group Hospital', 'Finance Manager')?.insurance_permissions, 19);
    assert.equal(role('Hargeisa Group Hospital', 'Billing Officer')?.insurance_permissions, 12);
    assert.equal(role('Hargeisa Group Hospital', 'Cashier')?.insurance_permissions, 3);
    for (const [name, fingerprint] of [
      ['Senior Doctor', '7bf79c8f9a8fc0971047c12fb42664ec'],
      ['Laboratory Technician', '3a2502080802023db0af74b195904ac7'],
      ['Laboratory Verifier', 'd9b50522b1a9b779b64e40c9cfac1093'],
      ['Nurse', '40f8bd6869738e437628cb73aaf829eb'],
    ]) assert.equal(role('Hargeisa Group Hospital', name)?.fingerprint, fingerprint, `${name} role permissions are unchanged`);
    assert.equal(role('Test Hospital B', 'Org B Administrator')?.fingerprint, 'fdc2246daad7e73e2e1f0ed34efe7595', 'Test Hospital B role permissions are unchanged');
    const unexpectedInsuranceGrants = await client.query(`SELECT count(*)::int AS count FROM hms.roles r JOIN hms.role_permissions rp ON rp.role_id=r.id JOIN hms.permissions p ON p.id=rp.permission_id WHERE p.module='insurance' AND NOT (r.organization_id=(SELECT id FROM hms.organizations WHERE name='Hargeisa Group Hospital') AND r.code IN ('admin','finance-manager','billing-officer','cashier'))`);
    assert.equal(unexpectedInsuranceGrants.rows[0].count, 0, 'Insurance was not granted outside Hargeisa finance roles');
    const assignmentFingerprint = await client.query(`SELECT md5(coalesce(string_agg(concat_ws(':',ur.id::text,ur.user_id::text,ur.role_id::text,coalesce(ur.facility_id::text,''),coalesce(ur.department_id::text,''),ur.active::text,coalesce(ur.starts_at::text,''),coalesce(ur.ends_at::text,'')),'|' ORDER BY ur.id),'')) AS fingerprint FROM hms.user_roles ur`);
    assert.equal(assignmentFingerprint.rows[0].fingerprint, 'dc01483285a4a7dac82a47a5ee853512', 'existing user-role assignments are unchanged');
    await client.query('COMMIT');

    const appUsers = await client.query(`SELECT u.id AS user_id,s.organization_id,s.id AS staff_id FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id JOIN hms.organizations o ON o.id=s.organization_id JOIN hms.user_roles ur ON ur.user_id=u.id JOIN hms.roles r ON r.id=ur.role_id WHERE o.name='Hargeisa Group Hospital' AND r.code='admin' AND ur.active AND u.status='active' ORDER BY u.id LIMIT 1`);
    assert.ok(appUsers.rows[0], 'an existing active development Administrator/staff identity is available');
    const { user_id: actorId, organization_id: orgId } = appUsers.rows[0];
    const facility = await client.query(`SELECT id FROM hms.facilities WHERE organization_id=$1 ORDER BY id LIMIT 1`, [orgId]);
    assert.ok(facility.rows[0], 'an existing Hargeisa facility is available');

    await client.query('BEGIN'); inTransaction = true;
    // Exercise the forward-only guard migration inside this rollback transaction.
    // Its DDL and all synthetic workflow data disappear together at the end.
    const guardsPath = path.join(root, 'database', 'migrations', '20260929_insurance_guards.sql');
    const guardsSql = fs.readFileSync(guardsPath, 'utf8').replace(/^BEGIN;\s*/m, '').replace(/COMMIT;\s*$/m, '');
    await client.query(guardsSql);

    const patientId = randomUUID();
    await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,date_of_birth_estimated,deceased,status,metadata) VALUES($1,$2,$3,'SYNTHETIC INSURANCE TEST',false,false,'active','{}'::jsonb)`, [patientId, orgId, `SYNTHETIC-INS-${randomUUID()}`]);
    const encounterId = randomUUID();
    await client.query(`INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata) VALUES($1,$2,$3,$4,'insurance_test','completed','{}'::jsonb)`, [encounterId, facility.rows[0].id, patientId, `SYNTHETIC-${randomUUID()}`]);
    const payerId = randomUUID();
    const payerCode = `SYN-${randomUUID().slice(0,8)}`;
    await client.query(`INSERT INTO hms.payers(id,organization_id,provider_code,name,payer_type,active,created_by_user_id,updated_by_user_id) VALUES($1,$2,$3,'Synthetic Insurance Provider','test',true,$4,$4)`, [payerId, orgId, payerCode, actorId]);
    await expectFailure(client, `INSERT INTO hms.payers(organization_id,provider_code,name,payer_type,active,created_by_user_id,updated_by_user_id) VALUES($1,$2,$3,'test',true,$4,$4)`, [orgId, payerCode, `Duplicate synthetic ${randomUUID()}`, actorId]);
    const thirdOrg = await client.query(`SELECT id FROM hms.organizations WHERE name='Test Hospital B'`);
    await expectFailure(client, `INSERT INTO hms.payers(organization_id,provider_code,name,payer_type,active,created_by_user_id,updated_by_user_id) VALUES($1,$2,$3,'test',true,$4,$4)`, [thirdOrg.rows[0].id, `SYN-${randomUUID().slice(0,8)}`, `Cross-org synthetic ${randomUUID()}`, actorId]);
    const coverageId = randomUUID();
    await client.query(`INSERT INTO hms.patient_coverages(id,organization_id,patient_id,payer_id,policy_number,member_number,priority,valid_from,coverage_percent,status,created_by_user_id,updated_by_user_id) VALUES($1,$2,$3,$4,$5,$6,'primary',CURRENT_DATE,80,'active',$7,$7)`, [coverageId, orgId, patientId, payerId, `SYNTHETIC-${randomUUID()}`, `SYNTHETIC-${randomUUID()}`, actorId]);
    const eligibilityId = randomUUID();
    await client.query(`INSERT INTO hms.insurance_eligibility_checks(id,organization_id,coverage_id,status,source,checked_by_user_id,notes) VALUES($1,$2,$3,'eligible','manual',$4,'Synthetic rollback-only eligibility test')`, [eligibilityId, orgId, coverageId, actorId]);
    await expectFailure(client, `UPDATE hms.insurance_eligibility_checks SET status='ineligible' WHERE id=$1`, [eligibilityId]);
    await expectFailure(client, `DELETE FROM hms.insurance_eligibility_checks WHERE id=$1`, [eligibilityId]);
    await expectFailure(client, `INSERT INTO hms.insurance_eligibility_checks(organization_id,coverage_id,status,source,checked_by_user_id) VALUES($1,$2,'eligible','payer_api',$3)`, [orgId, coverageId, actorId]);
    await expectFailure(client, `UPDATE hms.patient_coverages SET status='expired' WHERE organization_id=$1 AND id=$2`, [orgId, coverageId]);
    await expectFailure(client, `DELETE FROM hms.patient_coverages WHERE organization_id=$1 AND id=$2`, [orgId, coverageId]);
    await client.query(`SELECT set_config('hms.insurance_workflow','policy_deactivate',true)`);
    await client.query(`UPDATE hms.patient_coverages SET status='inactive',updated_by_user_id=$3 WHERE organization_id=$1 AND id=$2`, [orgId, coverageId, actorId]);
    await client.query(`SELECT set_config('hms.insurance_workflow','policy_activate',true)`);
    await client.query(`UPDATE hms.patient_coverages SET status='active',updated_by_user_id=$3 WHERE organization_id=$1 AND id=$2`, [orgId, coverageId, actorId]);

    const chargeId = randomUUID();
    await client.query(`INSERT INTO hms.charge_catalog(id,organization_id,code,name,category,default_price,taxable,active,metadata) VALUES($1,$2,$3,'Synthetic Insurance integration service','test',100,false,true,'{}'::jsonb)`, [chargeId, orgId, `SYN-INS-${randomUUID()}`]);
    const accountId = randomUUID();
    await client.query(`INSERT INTO hms.patient_accounts(id,organization_id,patient_id,account_number,status,currency,metadata) VALUES($1,$2,$3,$4,'active','USD','{}'::jsonb)`, [accountId, orgId, patientId, `SYNTHETIC-${randomUUID()}`]);

    async function makeInvoice(amount, suffix) {
      const invoiceId = randomUUID();
      await client.query("SELECT set_config('hms.billing_workflow','',true)");
      await client.query(`INSERT INTO hms.invoices(id,organization_id,facility_id,patient_id,encounter_id,patient_account_id,invoice_number,invoice_date,currency,subtotal,discount_amount,tax_amount,total_amount,paid_amount,balance_amount,status,created_by,idempotency_key,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,CURRENT_DATE,'USD',0,0,0,0,0,0,'draft',$8,$9,'{}'::jsonb)`, [invoiceId, orgId, facility.rows[0].id, patientId, encounterId, accountId, `SYNTHETIC-INS-${suffix}-${randomUUID()}`, actorId, `insurance-test-${randomUUID()}`]);
      await client.query(`INSERT INTO hms.invoice_items(id,organization_id,invoice_id,charge_id,description,quantity,unit_price,discount_amount,tax_amount,line_total,created_by_user_id) VALUES($1,$2,$3,$4,'Synthetic Insurance invoice item',1,$5,0,0,$5,$6)`, [randomUUID(), orgId, invoiceId, chargeId, amount, actorId]);
      await client.query(`UPDATE hms.invoices SET subtotal=$3,total_amount=$3,balance_amount=$3 WHERE organization_id=$1 AND id=$2`, [orgId, invoiceId, amount]);
      await client.query(`SELECT set_config('hms.billing_workflow','issue_invoice',true)`);
      const issueReady = await client.query(`SELECT current_setting('hms.billing_workflow',true) AS workflow,status,issued_by_user_id IS NOT NULL AS has_issuer,finalized_by IS NOT NULL AS has_finalizer,finalized_at IS NOT NULL AS has_finalized_at FROM hms.invoices WHERE organization_id=$1 AND id=$2`, [orgId, invoiceId]);
      assert.deepEqual(issueReady.rows[0], { workflow: 'issue_invoice', status: 'draft', has_issuer: false, has_finalizer: false, has_finalized_at: false }, 'synthetic invoice is ready for the explicit issue transition');
      await client.query(`UPDATE hms.invoices SET status='issued',issued_by_user_id=$3,finalized_by=$3,finalized_at=now() WHERE organization_id=$1 AND id=$2`, [orgId, invoiceId, actorId]);
      return invoiceId;
    }
    async function makeClaim(invoiceId) {
      const claimId = randomUUID();
      await client.query(`INSERT INTO hms.claims(id,organization_id,patient_id,encounter_id,coverage_id,invoice_id,claim_number,claim_date,status,claimed_amount,submitted_amount,created_by_user_id,updated_by_user_id) SELECT $1,$2,$3,$4,$5,$6,$7,CURRENT_DATE,'draft',i.total_amount,0,$8,$8 FROM hms.invoices i WHERE i.organization_id=$2 AND i.id=$6`, [claimId, orgId, patientId, encounterId, coverageId, invoiceId, `SYNTHETIC-CLM-${randomUUID()}`, actorId]);
      const item = await client.query(`SELECT id,charge_id,description,quantity::text,line_total::text FROM hms.invoice_items WHERE organization_id=$1 AND invoice_id=$2 ORDER BY id LIMIT 1`, [orgId, invoiceId]);
      await client.query(`INSERT INTO hms.insurance_claim_items(organization_id,claim_id,invoice_id,invoice_item_id,service_date,description,quantity,billed_amount,submitted_amount,status) VALUES($1,$2,$3,$4,CURRENT_DATE,$5,$6,$7,$7,'draft')`, [orgId, claimId, invoiceId, item.rows[0].id, item.rows[0].description, item.rows[0].quantity, item.rows[0].line_total]);
      return claimId;
    }

    const invoiceId = await makeInvoice('100.00', 'CLAIM');
    const claimId = await makeClaim(invoiceId);
    await expectFailure(client, `UPDATE hms.claims SET status='submitted',submitted_at=now(),submitted_by_user_id=$3,submitted_amount=claimed_amount,updated_by_user_id=$3 WHERE organization_id=$1 AND id=$2`, [orgId, claimId, actorId]);
    await expectFailure(client, `UPDATE hms.insurance_claim_items SET status='submitted' WHERE organization_id=$1 AND claim_id=$2`, [orgId, claimId]);
    await client.query(`SELECT set_config('hms.insurance_workflow','claim_submit',true)`);
    await client.query(`UPDATE hms.claims SET status='submitted',submitted_at=now(),submitted_by_user_id=$3,submitted_amount=claimed_amount,updated_by_user_id=$3 WHERE organization_id=$1 AND id=$2`, [orgId, claimId, actorId]);
    await client.query(`UPDATE hms.insurance_claim_items SET status='submitted' WHERE organization_id=$1 AND claim_id=$2`, [orgId, claimId]);
    await client.query(`SELECT set_config('hms.insurance_workflow','claim_accept',true)`);
    await client.query(`UPDATE hms.claims SET status='accepted',accepted_at=now(),accepted_by_user_id=$3,updated_by_user_id=$3 WHERE organization_id=$1 AND id=$2`, [orgId, claimId, actorId]);
    await client.query(`UPDATE hms.insurance_claim_items SET status='accepted' WHERE organization_id=$1 AND claim_id=$2`, [orgId, claimId]);
    await client.query(`SELECT set_config('hms.insurance_workflow','claim_approve',true)`);
    await client.query(`UPDATE hms.claims SET status='partially_approved',approved_amount='60.00',rejected_amount='40.00',approved_at=now(),approved_by_user_id=$3,updated_by_user_id=$3 WHERE organization_id=$1 AND id=$2`, [orgId, claimId, actorId]);
    await client.query(`UPDATE hms.insurance_claim_items SET approved_amount='60.00',patient_responsibility_amount=billed_amount-'60.00',status='partially_approved' WHERE organization_id=$1 AND claim_id=$2`, [orgId, claimId]);
    await expectFailure(client, `UPDATE hms.claims SET notes='tampered' WHERE organization_id=$1 AND id=$2`, [orgId, claimId]);
    await expectFailure(client, `DELETE FROM hms.claims WHERE organization_id=$1 AND id=$2`, [orgId, claimId]);
    const approved = await client.query(`SELECT cl.status,cl.claimed_amount::text,cl.approved_amount::text,cl.rejected_amount::text,ci.patient_responsibility_amount::text FROM hms.claims cl JOIN hms.insurance_claim_items ci ON ci.organization_id=cl.organization_id AND ci.claim_id=cl.id WHERE cl.organization_id=$1 AND cl.id=$2`, [orgId, claimId]);
    assert.deepEqual(approved.rows[0], { status: 'partially_approved', claimed_amount: '100.00', approved_amount: '60.00', rejected_amount: '40.00', patient_responsibility_amount: '40.00' }, 'claim cents and patient responsibility reconcile exactly through the controlled workflow');

    const cancelInvoice = await makeInvoice('25.00', 'CANCEL');
    const cancelledClaim = await makeClaim(cancelInvoice);
    await client.query(`SELECT set_config('hms.insurance_workflow','claim_cancel',true)`);
    await client.query(`UPDATE hms.claims SET status='cancelled',cancelled_at=now(),cancelled_by_user_id=$3,cancelled_reason='Synthetic rollback-only test',updated_by_user_id=$3 WHERE organization_id=$1 AND id=$2`, [orgId, cancelledClaim, actorId]);
    await client.query(`UPDATE hms.insurance_claim_items SET status='cancelled' WHERE organization_id=$1 AND claim_id=$2`, [orgId, cancelledClaim]);
    const rejectedClaim = await makeClaim(cancelInvoice);
    await client.query(`SELECT set_config('hms.insurance_workflow','claim_submit',true)`);
    await client.query(`UPDATE hms.claims SET status='submitted',submitted_at=now(),submitted_by_user_id=$3,submitted_amount=claimed_amount,updated_by_user_id=$3 WHERE organization_id=$1 AND id=$2`, [orgId, rejectedClaim, actorId]);
    await client.query(`UPDATE hms.insurance_claim_items SET status='submitted' WHERE organization_id=$1 AND claim_id=$2`, [orgId, rejectedClaim]);
    await client.query(`SELECT set_config('hms.insurance_workflow','claim_reject',true)`);
    await client.query(`UPDATE hms.claims SET status='rejected',approved_amount=0,rejected_amount=claimed_amount,responded_at=now(),rejection_reason='Synthetic rollback-only payer rejection',rejected_by_user_id=$3,updated_by_user_id=$3 WHERE organization_id=$1 AND id=$2`, [orgId, rejectedClaim, actorId]);
    await client.query(`UPDATE hms.insurance_claim_items SET approved_amount=0,patient_responsibility_amount=billed_amount,status='rejected' WHERE organization_id=$1 AND claim_id=$2`, [orgId, rejectedClaim]);
    const rejected = await client.query(`SELECT cl.status,ci.patient_responsibility_amount::text FROM hms.claims cl JOIN hms.insurance_claim_items ci ON ci.organization_id=cl.organization_id AND ci.claim_id=cl.id WHERE cl.organization_id=$1 AND cl.id=$2`, [orgId, rejectedClaim]);
    assert.deepEqual(rejected.rows[0], { status: 'rejected', patient_responsibility_amount: '25.00' }, 'rejected claim amount remains patient responsibility without mutating Billing balances');

    const otherOrg = await client.query(`SELECT id FROM hms.organizations WHERE name='Test Hospital'`);
    const otherPatient = await client.query(`SELECT id FROM hms.patients WHERE organization_id=$1 ORDER BY id LIMIT 1`, [otherOrg.rows[0].id]);
    assert.ok(otherPatient.rows[0], 'second organization has a pre-existing development patient for relationship validation');
    await expectFailure(client, `INSERT INTO hms.patient_coverages(organization_id,patient_id,payer_id,policy_number,member_number,priority,valid_from,status,created_by_user_id,updated_by_user_id) VALUES($1,$2,$3,$4,$5,'primary',CURRENT_DATE,'active',$6,$6)`, [orgId, otherPatient.rows[0].id, payerId, `CROSS-${randomUUID()}`, `CROSS-${randomUUID()}`, actorId]);
    const thirdPatient = await client.query(`SELECT id FROM hms.patients WHERE organization_id=$1 ORDER BY id LIMIT 1`, [thirdOrg.rows[0].id]);
    assert.ok(thirdPatient.rows[0], 'third organization has a pre-existing development patient for relationship validation');
    await expectFailure(client, `INSERT INTO hms.patient_coverages(organization_id,patient_id,payer_id,policy_number,member_number,priority,valid_from,status,created_by_user_id,updated_by_user_id) VALUES($1,$2,$3,$4,$5,'primary',CURRENT_DATE,'active',$6,$6)`, [orgId, thirdPatient.rows[0].id, payerId, `CROSS-${randomUUID()}`, `CROSS-${randomUUID()}`, actorId]);
    await expectFailure(client, `UPDATE hms.payers SET active=false WHERE organization_id=$1 AND id=$2`, [orgId, payerId]);
    await client.query(`SELECT set_config('hms.insurance_workflow','provider_deactivate',true)`);
    await client.query(`UPDATE hms.payers SET active=false,updated_by_user_id=$3 WHERE organization_id=$1 AND id=$2`, [orgId, payerId, actorId]);
    await expectFailure(client, `INSERT INTO hms.patient_coverages(organization_id,patient_id,payer_id,policy_number,member_number,priority,valid_from,status,created_by_user_id,updated_by_user_id) VALUES($1,$2,$3,$4,$5,'primary',CURRENT_DATE,'active',$6,$6)`, [orgId, patientId, payerId, `INACTIVE-${randomUUID()}`, `INACTIVE-${randomUUID()}`, actorId]);
    await expectFailure(client, `DELETE FROM hms.payers WHERE organization_id=$1 AND id=$2`, [orgId, payerId]);

    await client.query('ROLLBACK'); inTransaction = false;
    await client.query('BEGIN TRANSACTION READ ONLY');
    for (const table of insuranceTables) {
      const count = await client.query(`SELECT count(*)::int AS count FROM hms.${table}`);
      assert.equal(count.rows[0].count, 0, `${table} contains no persistent synthetic records`);
    }
    for (const table of financeTables) {
      const count = await client.query(`SELECT count(*)::int AS count FROM hms.${table}`);
      assert.equal(count.rows[0].count, 0, `${table} contains no persistent synthetic financial records`);
    }
    const audit = await client.query(`SELECT count(*)::int AS count FROM hms.audit_logs WHERE action LIKE 'insurance.%'`);
    assert.equal(audit.rows[0].count, 0, 'rollback-only Insurance test events do not persist');
    const guardTriggers = await client.query(`SELECT count(*)::int AS count FROM pg_trigger WHERE NOT tgisinternal AND tgname=ANY($1::text[])`, [['insurance_provider_workflow_guard','insurance_policy_workflow_guard','insurance_eligibility_immutable','insurance_claim_workflow_guard','insurance_claim_item_workflow_guard']]);
    assert.equal(guardTriggers.rows[0].count, baselineGuardTriggerCount, 'rollback-only trigger DDL leaves the installed trigger state unchanged');
    await client.query('COMMIT');
    await t.test('rollback-only records and audit rows leave no persistent changes, trigger state is unchanged', () => assert.ok(true));
  } finally {
    if (inTransaction) {
      try { await client.query('ROLLBACK'); } catch { /* retain assertion context */ }
    }
    await client.end();
  }
});
