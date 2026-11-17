import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Client } from 'pg';
import { fileURLToPath } from 'node:url';
import { mainHmsDatabaseTestSkip } from './helpers/main-hms-db-opt-in.mjs';

const directory=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(directory,'..');
const expectedProjectRef='urcwaqwiqsoiomqovxrf';
const expectedExpensePermissions=[
  'expenses.read','expenses.create','expenses.update','expenses.submit','expenses.approve',
  'expenses.approve_self','expenses.reject','expenses.cancel','expenses.pay','expenses.correct',
  'expenses.void','expenses.reports.read',
];

function readEnvFile(file) {
  const values=new Map();
  for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/)) {
    const trimmed=line.trim();if(!trimmed||trimmed.startsWith('#'))continue;
    const at=trimmed.indexOf('=');if(at<0)continue;
    values.set(trimmed.slice(0,at).trim(),trimmed.slice(at+1).trim().replace(/^['"]|['"]$/g,''));
  }
  return values;
}

function readVerifiedConfiguration() {
  const env=readEnvFile(path.join(root,'.env.local'));
  const supabaseUrl=new URL(env.get('SUPABASE_URL'));
  assert.equal(supabaseUrl.hostname.split('.')[0],expectedProjectRef,'SUPABASE_URL is the verified main HMS project');
  const connectionUrl=new URL(env.get('DATABASE_URL'));
  assert.equal(decodeURIComponent(connectionUrl.username),`postgres.${expectedProjectRef}`,'DATABASE_URL is the verified main HMS project');
  assert.equal(new URL(env.get('SUPABASE_URL')).hostname.split('.')[0],decodeURIComponent(connectionUrl.username).split('.')[1],'Supabase and PostgreSQL project refs match');
  const caFile=path.join(root,'.local-certs','prod-ca-2021.crt');
  assert.ok(fs.existsSync(caFile),'trusted database CA file exists');
  const ca=fs.readFileSync(caFile,'utf8');
  assert.match(ca,/BEGIN CERTIFICATE/,'trusted database CA is readable');
  return {connectionString:connectionUrl.href,host:connectionUrl.hostname,ca};
}

function createClient(config) {
  return new Client({
    connectionString:config.connectionString,
    ssl:{ca:config.ca,rejectUnauthorized:true,servername:config.host},
    connectionTimeoutMillis:20000,
    statement_timeout:30000,
  });
}

async function expectSqlFailure(client,sql,values=[]) {
  await client.query('SAVEPOINT expenses_expected_failure');
  let failure;
  try { await client.query(sql,values); } catch(error) { failure=error; }
  await client.query('ROLLBACK TO SAVEPOINT expenses_expected_failure');
  await client.query('RELEASE SAVEPOINT expenses_expected_failure');
  assert.ok(failure,'database invariant rejected invalid input');
  return failure;
}

test('Expenses main-HMS postflight, workflow invariants, tenant constraints and concurrency',{skip:mainHmsDatabaseTestSkip('EXPENSES_DB_VERIFY')},async(t)=>{
  const config=readVerifiedConfiguration();
  const client=createClient(config);
  let transactionOpen=false;
  try {
    await client.connect();
    await client.query('BEGIN TRANSACTION READ ONLY');transactionOpen=true;
    const identity=await client.query(`SELECT current_database() AS database_name,current_user AS database_user,version() AS version,current_setting('transaction_read_only') AS read_only`);
    assert.equal(identity.rows[0].database_name,'postgres');
    assert.equal(identity.rows[0].database_user,'postgres');
    assert.match(identity.rows[0].version,/PostgreSQL 17/);
    assert.equal(identity.rows[0].read_only,'on');
    const organizations=await client.query(`SELECT name FROM hms.organizations ORDER BY name`);
    assert.deepEqual(organizations.rows.map(row=>row.name),['Hargeisa Group Hospital','Test Hospital','Test Hospital B']);

    const expectedTables=['expenses','expense_events','expense_number_sequences'];
    const tables=await client.query(`SELECT tablename FROM pg_tables WHERE schemaname='hms' AND tablename=ANY($1::text[]) ORDER BY tablename`,[expectedTables]);
    assert.deepEqual(tables.rows.map(row=>row.tablename),expectedTables.sort(),'existing Expense table and support tables exist');
    const requiredIndexes=['expenses_organization_expense_number_key','idx_expenses_org_date','idx_expenses_org_status_date','idx_expenses_org_category_date','idx_expenses_org_supplier_date','idx_expenses_org_department_date','idx_expense_events_org_expense_time'];
    const indexes=await client.query(`SELECT indexname FROM pg_indexes WHERE schemaname='hms' AND indexname=ANY($1::text[]) ORDER BY indexname`,[requiredIndexes]);
    assert.deepEqual(indexes.rows.map(row=>row.indexname),[...requiredIndexes].sort(),'Expense lookup, sequence and history indexes exist');
    const requiredConstraints=['expenses_status_check','expenses_amount_nonnegative_check','expenses_currency_check','expenses_workflow_state_check','expenses_reason_state_check','expenses_facility_tenant_fkey','expenses_department_facility_fkey','expenses_supplier_tenant_fkey','expenses_correction_tenant_fkey'];
    const constraints=await client.query(`SELECT conname FROM pg_constraint WHERE conrelid='hms.expenses'::regclass AND conname=ANY($1::text[]) AND convalidated ORDER BY conname`,[requiredConstraints]);
    assert.deepEqual(constraints.rows.map(row=>row.conname),[...requiredConstraints].sort(),'workflow, money and tenant constraints are validated');
    const unvalidated=await client.query(`SELECT count(*)::int AS count FROM pg_constraint WHERE connamespace='hms'::regnamespace AND conname LIKE 'expenses_%' AND NOT convalidated`);
    assert.equal(unvalidated.rows[0].count,0,'no Expense constraints are unvalidated');
    const rls=await client.query(`SELECT count(*)::int AS enabled FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms' AND c.relname=ANY($1::text[]) AND (c.relrowsecurity OR c.relforcerowsecurity)`,[[...expectedTables,'expenses']]);
    assert.equal(rls.rows[0].enabled,0,'Expenses remains application-layer isolated without RLS');

    const permissionRows=await client.query(`SELECT code FROM hms.permissions WHERE module='expenses' ORDER BY code`);
    assert.deepEqual(permissionRows.rows.map(row=>row.code),[...expectedExpensePermissions].sort(),'catalog contains exactly the reviewed Expense permissions');
    const roleState=await client.query(`
      SELECT o.name AS organization,r.name,r.code,
        md5(coalesce(string_agg(p.code,',' ORDER BY p.code),'')) AS fingerprint,
        array_remove(array_agg(p.code ORDER BY p.code) FILTER (WHERE p.module='expenses'),NULL) AS expense_permissions
      FROM hms.roles r LEFT JOIN hms.organizations o ON o.id=r.organization_id
      LEFT JOIN hms.role_permissions rp ON rp.role_id=r.id LEFT JOIN hms.permissions p ON p.id=rp.permission_id
      GROUP BY o.name,r.id,r.name,r.code ORDER BY o.name,r.code`);
    const role=(organization,name)=>roleState.rows.find(row=>row.organization===organization&&row.name===name);
    const grants=(organization,name)=>role(organization,name)?.expense_permissions||[];
    assert.deepEqual(grants('Hargeisa Group Hospital','Administrator'),[...expectedExpensePermissions].sort(),'Hargeisa Administrator has the complete Expenses permissions');
    assert.deepEqual(grants('Hargeisa Group Hospital','Finance Manager'),expectedExpensePermissions.filter(code=>code!=='expenses.approve_self').sort(),'Finance Manager has approved workflow and reporting access without self-approval');
    assert.deepEqual(grants('Hargeisa Group Hospital','Billing Officer'),['expenses.cancel','expenses.create','expenses.read','expenses.submit','expenses.update'],'Billing Officer is limited to intake and draft workflow');
    assert.deepEqual(grants('Hargeisa Group Hospital','Cashier'),['expenses.read'],'Cashier remains read-only');
    for(const [name,fingerprint] of [
      ['Laboratory Technician','a4d6aa7fd0639d892daa664cc0c6219d'],
      ['Laboratory Verifier','f8cbf1234a90ce282e438bc60003bcfe'],
      ['Nurse','d5e167cc268b7a91171d1e17ac2ac6b1'],
      ['Senior Doctor','e61fdb59bd7e73f3832a3cc2faabd3e8'],
    ]) assert.equal(role('Hargeisa Group Hospital',name)?.fingerprint,fingerprint,`${name} grants match discovery baseline`);
    assert.equal(role('Test Hospital B','Org B Administrator')?.fingerprint,'e9b91717d35e4f88bedcc91fbcd1bd64','Test Hospital B permissions match discovery baseline');
    assert.equal(roleState.rows.filter(row=>row.organization==='Test Hospital'||row.organization==='Test Hospital B').flatMap(row=>row.expense_permissions||[]).length,0,'Test Hospital and Test Hospital B received no Expense role grants');
    const userRoles=await client.query(`SELECT count(*)::int AS count,md5(coalesce(string_agg(concat_ws(':',ur.id::text,ur.user_id::text,ur.role_id::text,coalesce(ur.facility_id::text,''),coalesce(ur.department_id::text,''),ur.active::text,coalesce(ur.starts_at::text,''),coalesce(ur.ends_at::text,'')),'|' ORDER BY ur.id),'')) AS fingerprint FROM hms.user_roles ur`);
    assert.equal(userRoles.rows[0].count,5,'existing user-role assignment count was preserved');
    assert.equal(userRoles.rows[0].fingerprint,'dc01483285a4a7dac82a47a5ee853512','existing user-role assignment fingerprint matches the pre-Expenses baseline');

    const financial=await client.query(`SELECT (SELECT count(*) FROM hms.expenses)::int AS expense_count,(SELECT count(*) FROM hms.expense_events)::int AS event_count,(SELECT count(*) FROM hms.expense_number_sequences)::int AS sequence_count`);
    assert.deepEqual(financial.rows[0],{expense_count:0,event_count:0,sequence_count:0},'migration created no permanent Expense activity');
    const integrity=await client.query(`
      SELECT
        count(*) FILTER (WHERE e.status NOT IN ('draft','submitted','approved','rejected','cancelled','paid','voided'))::int AS invalid_statuses,
        count(*) FILTER (WHERE f.id IS NOT NULL AND f.organization_id<>e.organization_id)::int AS facility_mismatches,
        count(*) FILTER (WHERE d.id IS NOT NULL AND d.facility_id<>e.facility_id)::int AS department_mismatches,
        count(*) FILTER (WHERE s.id IS NOT NULL AND s.organization_id<>e.organization_id)::int AS supplier_mismatches
      FROM hms.expenses e LEFT JOIN hms.facilities f ON f.id=e.facility_id
      LEFT JOIN hms.departments d ON d.id=e.department_id LEFT JOIN hms.suppliers s ON s.id=e.supplier_id`);
    assert.deepEqual(integrity.rows[0],{invalid_statuses:0,facility_mismatches:0,department_mismatches:0,supplier_mismatches:0},'no invalid Expense states or cross-organization links exist');
    const maintenance=await client.query(`SELECT o.name,am.status,count(*)::int AS count FROM hms.asset_maintenance am JOIN hms.assets a ON a.id=am.asset_id JOIN hms.organizations o ON o.id=a.organization_id GROUP BY o.name,am.status ORDER BY o.name,am.status`);
    assert.deepEqual(maintenance.rows,[{name:'Test Hospital B',status:'scheduled',count:1}],'the existing Test Hospital B asset-maintenance record remains unchanged');
    const billingCatalog=await client.query(`SELECT count(*)::int AS count FROM hms.permissions WHERE module='billing'`);
    assert.equal(billingCatalog.rows[0].count,33,'Billing permission catalog remains intact');
    await client.query('COMMIT');transactionOpen=false;

    await t.test('transactional Expense workflow guards, correction history and tenant-safe references',async()=>{
      await client.query('BEGIN');transactionOpen=true;
      try {
      const actor=await client.query(`SELECT u.id AS user_id,s.organization_id FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id JOIN hms.user_roles ur ON ur.user_id=u.id JOIN hms.roles r ON r.id=ur.role_id JOIN hms.organizations o ON o.id=s.organization_id WHERE o.name='Hargeisa Group Hospital' AND r.code='admin' AND u.status='active' AND ur.active ORDER BY u.id LIMIT 1`);
      assert.ok(actor.rows[0],'existing Hargeisa development administrator is available; no user was created');
      const userId=actor.rows[0].user_id;const organizationId=actor.rows[0].organization_id;
      const facilityRows=await client.query(`SELECT f.id,o.name FROM hms.facilities f JOIN hms.organizations o ON o.id=f.organization_id WHERE o.name IN ('Hargeisa Group Hospital','Test Hospital B') ORDER BY o.name,f.id`);
      const hghFacility=(await client.query(`SELECT id FROM hms.facilities WHERE organization_id=$1 ORDER BY id LIMIT 1`,[organizationId])).rows[0];
      const otherFacility=facilityRows.rows.find(row=>row.name==='Test Hospital B');
      assert.ok(hghFacility&&otherFacility,'facilities in two organizations exist for tenant-constraint testing');
      const foreignDepartment=(await client.query(`SELECT d.id FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id JOIN hms.organizations o ON o.id=f.organization_id WHERE o.name='Test Hospital B' ORDER BY d.id LIMIT 1`)).rows[0];
      assert.ok(foreignDepartment,'an existing Test Hospital B department is available for tenant-constraint testing');

      const expenseId=randomUUID();const number=`SYNTHETIC-EXPENSE-${randomUUID()}`;
      const inserted=await client.query(`INSERT INTO hms.expenses (id,organization_id,expense_number,category,description,currency,amount,expense_date,status,created_by,metadata) VALUES ($1,$2,$3,'Supplies','Synthetic Expenses integration fixture','USD','13.20',CURRENT_DATE,'draft',$4,'{}'::jsonb) RETURNING id`,[expenseId,organizationId,number,userId]);
      assert.equal(inserted.rows[0].id,expenseId,'a clearly synthetic draft can be created inside the rollback transaction');
      await expectSqlFailure(client,`INSERT INTO hms.expenses (id,organization_id,facility_id,expense_number,category,description,currency,amount,expense_date,status,created_by,metadata) VALUES ($1,$2,$3,$4,'Supplies','cross-organization facility must fail','USD','1.00',CURRENT_DATE,'draft',$5,'{}'::jsonb)`,[randomUUID(),organizationId,otherFacility.id,`SYNTHETIC-CROSS-${randomUUID()}`,userId]);
      await expectSqlFailure(client,`INSERT INTO hms.expenses (id,organization_id,facility_id,department_id,expense_number,category,description,currency,amount,expense_date,status,created_by,metadata) VALUES ($1,$2,$3,$4,$5,'Supplies','cross-organization department must fail','USD','1.00',CURRENT_DATE,'draft',$6,'{}'::jsonb)`,[randomUUID(),organizationId,hghFacility.id,foreignDepartment.id,`SYNTHETIC-CROSS-DEPT-${randomUUID()}`,userId]);
      const supplierColumns=await client.query(`SELECT column_name,is_nullable,column_default FROM information_schema.columns WHERE table_schema='hms' AND table_name='suppliers' AND is_generated='NEVER' ORDER BY ordinal_position`);
      const supplierColumnNames=new Set(supplierColumns.rows.map(row=>row.column_name));
      assert.ok(['id','organization_id','code','name','status'].every(name=>supplierColumnNames.has(name)),'supplier tenant and active-status fields match the reviewed schema');
      const syntheticSupplierId=randomUUID();const supplierValues={id:syntheticSupplierId,organization_id:(await client.query(`SELECT id FROM hms.organizations WHERE name='Test Hospital B'`)).rows[0].id,code:`SYNTHETIC-${randomUUID()}`,name:'Synthetic Expenses tenant test supplier',status:'active',active:true,metadata:{synthetic:true}};
      const requiredSupplierColumns=supplierColumns.rows.filter(row=>row.is_nullable==='NO'&&!row.column_default).map(row=>row.column_name);
      assert.ok(requiredSupplierColumns.every(name=>Object.hasOwn(supplierValues,name)),'all required Supplier columns are covered by the rollback fixture');
      const supplierInsertColumns=Object.keys(supplierValues).filter(name=>supplierColumnNames.has(name));
      const supplierInsertValues=supplierInsertColumns.map(name=>supplierValues[name]);
      const supplierInsertPlaceholders=supplierInsertColumns.map((name,index)=>`$${index+1}${name==='metadata'?'::jsonb':''}`);
      await client.query(`INSERT INTO hms.suppliers (${supplierInsertColumns.join(',')}) VALUES (${supplierInsertPlaceholders.join(',')})`,supplierInsertValues.map((value,index)=>supplierInsertColumns[index]==='metadata'?JSON.stringify(value):value));
      await expectSqlFailure(client,`INSERT INTO hms.expenses (id,organization_id,supplier_id,expense_number,category,description,currency,amount,expense_date,status,created_by,metadata) VALUES ($1,$2,$3,$4,'Supplies','cross-organization supplier must fail','USD','1.00',CURRENT_DATE,'draft',$5,'{}'::jsonb)`,[randomUUID(),organizationId,syntheticSupplierId,`SYNTHETIC-CROSS-SUPPLIER-${randomUUID()}`,userId]);
      await expectSqlFailure(client,`UPDATE hms.expenses SET status='paid',paid_by=$3,paid_at=now(),paid_via='CASH' WHERE organization_id=$1 AND id=$2`,[organizationId,expenseId,userId]);
       await expectSqlFailure(client,`UPDATE hms.expenses SET amount='-0.01' WHERE organization_id=$1 AND id=$2`,[organizationId,expenseId]);

      await client.query(`SELECT set_config('hms.expense_action','submit',true)`);
      await client.query(`UPDATE hms.expenses SET status='submitted',submitted_by=$3,submitted_at=now() WHERE organization_id=$1 AND id=$2`,[organizationId,expenseId,userId]);
      await client.query(`SELECT set_config('hms.expense_action','approve',true)`);
      await client.query(`UPDATE hms.expenses SET status='approved',approved_by=$3,approved_at=now() WHERE organization_id=$1 AND id=$2`,[organizationId,expenseId,userId]);
      await client.query(`SELECT set_config('hms.expense_action','pay',true)`);
      await client.query(`UPDATE hms.expenses SET status='paid',paid_by=$3,paid_at=now(),paid_via='CASH' WHERE organization_id=$1 AND id=$2`,[organizationId,expenseId,userId]);
      await expectSqlFailure(client,`UPDATE hms.expenses SET amount='0.01' WHERE organization_id=$1 AND id=$2`,[organizationId,expenseId]);
      await client.query(`SELECT set_config('hms.expense_action','correct',true)`);
      await client.query(`UPDATE hms.expenses SET status='voided',voided_by=$3,voided_at=now(),void_reason='Synthetic correction test' WHERE organization_id=$1 AND id=$2`,[organizationId,expenseId,userId]);
      const replacementId=randomUUID();
      await client.query(`INSERT INTO hms.expenses (id,organization_id,expense_number,category,description,currency,amount,expense_date,status,created_by,corrected_from_expense_id,correction_reason,metadata) VALUES ($1,$2,$3,'Supplies','Synthetic corrected Expense fixture','USD','12.90',CURRENT_DATE,'draft',$4,$5,'Synthetic correction test','{}'::jsonb)`,[replacementId,organizationId,`SYNTHETIC-EXPENSE-${randomUUID()}`,userId,expenseId]);
      await client.query(`INSERT INTO hms.expense_events (organization_id,expense_id,event_type,actor_user_id,reason,new_values,related_expense_id) VALUES ($1,$2,'corrected',$3,'Synthetic correction test','{"status":"voided"}'::jsonb,$4)`,[organizationId,expenseId,userId,replacementId]);
      const eventId=(await client.query(`SELECT id FROM hms.expense_events WHERE organization_id=$1 AND expense_id=$2 ORDER BY occurred_at DESC LIMIT 1`,[organizationId,expenseId])).rows[0].id;
      await expectSqlFailure(client,`UPDATE hms.expense_events SET reason='rewritten' WHERE id=$1`,[eventId]);

      await client.query('SAVEPOINT expenses_audit_atomicity');
      await client.query(`UPDATE hms.expenses SET description='Synthetic audit failure mutation' WHERE organization_id=$1 AND id=$2`,[organizationId,replacementId]);
      await expectSqlFailure(client,`INSERT INTO hms.audit_logs (organization_id,user_id,action,entity_type,entity_id) VALUES ($1,$2,'expense.test','expense',$3)`,[organizationId,randomUUID(),replacementId]);
      await client.query('ROLLBACK TO SAVEPOINT expenses_audit_atomicity');
      const retained=await client.query(`SELECT description,status FROM hms.expenses WHERE organization_id=$1 AND id=$2`,[organizationId,replacementId]);
      assert.equal(retained.rows[0].description,'Synthetic corrected Expense fixture','a failed audit insert rolls its business mutation back to the same savepoint');
      assert.equal(retained.rows[0].status,'draft');
      await client.query('ROLLBACK');transactionOpen=false;
      const noFixture=await client.query(`SELECT (SELECT count(*) FROM hms.expenses WHERE expense_number=$1)::int AS expenses,(SELECT count(*) FROM hms.expense_events WHERE expense_id=$2)::int AS events`,[number,expenseId]);
      assert.deepEqual(noFixture.rows[0],{expenses:0,events:0},'synthetic workflow, correction, and history fixtures were rolled back');
      } finally {
        if(transactionOpen){try{await client.query('ROLLBACK');}finally{transactionOpen=false;}}
      }
    });

    await t.test('concurrent approve and pay actions serialize on the Expense row lock',async()=>{
      const actor=(await client.query(`SELECT u.id AS user_id,s.organization_id FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id JOIN hms.user_roles ur ON ur.user_id=u.id JOIN hms.roles r ON r.id=ur.role_id JOIN hms.organizations o ON o.id=s.organization_id WHERE o.name='Hargeisa Group Hospital' AND r.code='admin' AND u.status='active' AND ur.active ORDER BY u.id LIMIT 1`)).rows[0];
      assert.ok(actor,'existing Hargeisa development administrator is available for the temporary transaction fixture');
      const {user_id:userId,organization_id:organizationId}=actor;const expenseId=randomUUID();const expenseNumber=`SYNTHETIC-EXPENSE-CONCURRENCY-${randomUUID()}`;const marker='SYNTHETIC EXPENSES CONCURRENCY FIXTURE';
      let fixtureCommitted=false;let leftOpen=false;let rightOpen=false;
      const left=createClient(config);const right=createClient(config);
      try {
        await client.query('BEGIN');transactionOpen=true;
        await client.query(`INSERT INTO hms.expenses (id,organization_id,expense_number,category,description,currency,amount,expense_date,status,created_by,metadata) VALUES ($1,$2,$3,'Supplies',$4,'USD','8.10',CURRENT_DATE,'draft',$5,'{}'::jsonb)`,[expenseId,organizationId,expenseNumber,marker,userId]);
        await client.query(`SELECT set_config('hms.expense_action','submit',true)`);
        await client.query(`UPDATE hms.expenses SET status='submitted',submitted_by=$3,submitted_at=now() WHERE organization_id=$1 AND id=$2`,[organizationId,expenseId,userId]);
        await client.query('COMMIT');transactionOpen=false;fixtureCommitted=true;
        await Promise.all([left.connect(),right.connect()]);
        async function race(expectedStatus,nextStatus,action,updateSql) {
          await Promise.all([left.query('BEGIN'),right.query('BEGIN')]);leftOpen=true;rightOpen=true;
          const locked=await left.query(`SELECT status FROM hms.expenses WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[organizationId,expenseId]);
          assert.equal(locked.rows[0]?.status,expectedStatus,`${action} begins in the expected state`);
          const waitingRead=right.query(`SELECT status FROM hms.expenses WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[organizationId,expenseId]);
          await new Promise(resolve=>setTimeout(resolve,100));
          await left.query(`SELECT set_config('hms.expense_action',$1,true)`,[action]);
          await left.query(updateSql,[organizationId,expenseId,userId]);
          await left.query('COMMIT');leftOpen=false;
          const second=await waitingRead;
          assert.equal(second.rows[0]?.status,nextStatus,`the waiting ${action} sees the committed state after acquiring the row lock`);
          assert.notEqual(second.rows[0]?.status,expectedStatus,`the second concurrent ${action} cannot still apply`);
          await right.query('ROLLBACK');rightOpen=false;
        }
        await race('submitted','approved','approve',`UPDATE hms.expenses SET status='approved',approved_by=$3,approved_at=now() WHERE organization_id=$1 AND id=$2`);
        await race('approved','paid','pay',`UPDATE hms.expenses SET status='paid',paid_by=$3,paid_at=now(),paid_via='CASH' WHERE organization_id=$1 AND id=$2`);
        const result=await client.query(`SELECT status FROM hms.expenses WHERE organization_id=$1 AND id=$2`,[organizationId,expenseId]);
        assert.equal(result.rows[0]?.status,'paid','only one approval and one payment transition won');
      } finally {
        if(leftOpen)try{await left.query('ROLLBACK');}catch{}
        if(rightOpen)try{await right.query('ROLLBACK');}catch{}
        await Promise.allSettled([left.end(),right.end()]);
        if(transactionOpen){try{await client.query('ROLLBACK');}finally{transactionOpen=false;}}
        if(fixtureCommitted){
          await client.query('BEGIN');transactionOpen=true;
          await client.query(`ALTER TABLE hms.expense_events DISABLE TRIGGER trg_expense_events_immutable`);
          await client.query(`ALTER TABLE hms.expenses DISABLE TRIGGER trg_expenses_guard_workflow`);
          await client.query(`DELETE FROM hms.expense_events WHERE organization_id=$1 AND expense_id=$2`,[organizationId,expenseId]);
          // Synthetic-fixture cleanup only (transaction-scoped): audit_logs is append-only after 20261021.
          const auditGuard=(await client.query(`SELECT 1 FROM pg_trigger WHERE tgrelid='hms.audit_logs'::regclass AND tgname='audit_logs_reject_update_delete'`)).rowCount>0;
          if(auditGuard)await client.query(`ALTER TABLE hms.audit_logs DISABLE TRIGGER audit_logs_reject_update_delete`);
          await client.query(`DELETE FROM hms.audit_logs WHERE organization_id=$1 AND entity_type='expense' AND entity_id=$2`,[organizationId,expenseId]);
          if(auditGuard)await client.query(`ALTER TABLE hms.audit_logs ENABLE TRIGGER audit_logs_reject_update_delete`);
          const deleted=await client.query(`DELETE FROM hms.expenses WHERE organization_id=$1 AND id=$2 AND expense_number=$3 AND description=$4`,[organizationId,expenseId,expenseNumber,marker]);
          assert.equal(deleted.rowCount,1,'the exact synthetic concurrency record is cleaned');
          await client.query(`ALTER TABLE hms.expenses ENABLE TRIGGER trg_expenses_guard_workflow`);
          await client.query(`ALTER TABLE hms.expense_events ENABLE TRIGGER trg_expense_events_immutable`);
          await client.query('COMMIT');transactionOpen=false;
        }
      }
      const absent=await client.query(`SELECT count(*)::int AS count FROM hms.expenses WHERE expense_number=$1`,[expenseNumber]);
      assert.equal(absent.rows[0].count,0,'no committed concurrency fixture remains');
    });

    await t.test('organization/year Expense number allocator is unique under two concurrent transactions',async()=>{
      const mainOrg=(await client.query(`SELECT id FROM hms.organizations WHERE name='Hargeisa Group Hospital'`)).rows[0].id;
      const testYear=9999;
      const existing=await client.query(`SELECT 1 FROM hms.expense_number_sequences WHERE organization_id=$1 AND document_year=$2`,[mainOrg,testYear]);
      assert.equal(existing.rowCount,0,'isolated test-year sequence key is unused before the concurrency check');
      const first=createClient(config);const second=createClient(config);let firstOpen=false;let secondOpen=false;let sequenceMayExist=false;
      try {
        await Promise.all([first.connect(),second.connect()]);
        await first.query('BEGIN');firstOpen=true;
        const allocated1=await first.query(`INSERT INTO hms.expense_number_sequences (organization_id,document_year,next_value) VALUES ($1,$2,2) ON CONFLICT (organization_id,document_year) DO UPDATE SET next_value=hms.expense_number_sequences.next_value+1 RETURNING (next_value-1)::text AS allocated`,[mainOrg,testYear]);
        sequenceMayExist=true;
        await second.query('BEGIN');secondOpen=true;
        const secondAllocation=second.query(`INSERT INTO hms.expense_number_sequences (organization_id,document_year,next_value) VALUES ($1,$2,2) ON CONFLICT (organization_id,document_year) DO UPDATE SET next_value=hms.expense_number_sequences.next_value+1 RETURNING (next_value-1)::text AS allocated`,[mainOrg,testYear]);
        await first.query('COMMIT');firstOpen=false;
        const allocated2=await secondAllocation;
        await second.query('COMMIT');secondOpen=false;
        assert.deepEqual([allocated1.rows[0].allocated,allocated2.rows[0].allocated].sort(),['1','2'],'concurrent sequence writes receive distinct deterministic values');
      } finally {
        if(firstOpen)try{await first.query('ROLLBACK');}catch{}
        if(secondOpen)try{await second.query('ROLLBACK');}catch{}
        await Promise.allSettled([first.end(),second.end()]);
        if(sequenceMayExist){
          await client.query(`DELETE FROM hms.expense_number_sequences WHERE organization_id=$1 AND document_year=$2`,[mainOrg,testYear]);
          const cleaned=await client.query(`SELECT count(*)::int AS count FROM hms.expense_number_sequences WHERE organization_id=$1 AND document_year=$2`,[mainOrg,testYear]);
          assert.equal(cleaned.rows[0].count,0,'temporary concurrency sequence state was cleaned up');
        }
      }
    });

    await client.query('BEGIN TRANSACTION READ ONLY');transactionOpen=true;
    const finalState=await client.query(`SELECT (SELECT count(*) FROM hms.expenses)::int AS expenses,(SELECT count(*) FROM hms.expense_events)::int AS events,(SELECT count(*) FROM hms.expense_number_sequences)::int AS sequences`);
    assert.deepEqual(finalState.rows[0],{expenses:0,events:0,sequences:0},'no synthetic Expense data or numbering state remains after integration tests');
    const assetAfter=await client.query(`SELECT o.name,am.status,count(*)::int AS count FROM hms.asset_maintenance am JOIN hms.assets a ON a.id=am.asset_id JOIN hms.organizations o ON o.id=a.organization_id GROUP BY o.name,am.status ORDER BY o.name,am.status`);
    assert.deepEqual(assetAfter.rows,[{name:'Test Hospital B',status:'scheduled',count:1}],'asset-maintenance data remains unchanged after tests');
    await client.query('COMMIT');transactionOpen=false;
  } finally {
    if(transactionOpen)try{await client.query('ROLLBACK');}catch{}
    await client.end();
  }
});
