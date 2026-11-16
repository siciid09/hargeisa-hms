import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Client } from 'pg';
import { fileURLToPath } from 'node:url';
import { mainHmsDatabaseTestSkip } from './helpers/main-hms-db-opt-in.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const expectedProject='urcwaqwiqsoiomqovxrf';
const roleFingerprints={
  'Hargeisa Group Hospital|admin':'b81ffcecd5b5541fafda07b1c4a1d3ba',
  'Hargeisa Group Hospital|billing-officer':'5068ff9834a712570e19b2427486d592',
  'Hargeisa Group Hospital|cashier':'0dcef5b2553916675ff570f86535a5af',
  'Hargeisa Group Hospital|finance-manager':'fa536b18e09767a10275379fbddf8b56',
  'Hargeisa Group Hospital|laboratory-technician':'a4d6aa7fd0639d892daa664cc0c6219d',
  'Hargeisa Group Hospital|laboratory-verifier':'f8cbf1234a90ce282e438bc60003bcfe',
  'Hargeisa Group Hospital|nurse':'d5e167cc268b7a91171d1e17ac2ac6b1',
  'Hargeisa Group Hospital|doctor':'e61fdb59bd7e73f3832a3cc2faabd3e8',
  'Test Hospital B|b-admin':'e9b91717d35e4f88bedcc91fbcd1bd64',
};
const expectedGrants={
  admin:['suppliers.activate','suppliers.create','suppliers.deactivate','suppliers.read','suppliers.update'],
  'finance-manager':['suppliers.activate','suppliers.create','suppliers.deactivate','suppliers.read','suppliers.update'],
  'billing-officer':['suppliers.create','suppliers.read','suppliers.update'],
  cashier:['suppliers.read'],
};

function readEnvironment() {
  const values=new Map();
  for(const line of fs.readFileSync(path.join(root,'.env.local'),'utf8').split(/\r?\n/)) {
    const value=line.trim();if(!value||value.startsWith('#'))continue;
    const at=value.indexOf('=');if(at<0)continue;
    values.set(value.slice(0,at).trim(),value.slice(at+1).trim().replace(/^['"]|['"]$/g,''));
  }
  const supabase=new URL(values.get('SUPABASE_URL'));
  const database=new URL(values.get('DATABASE_URL'));
  const supabaseRef=supabase.hostname.split('.')[0];
  const databaseUser=decodeURIComponent(database.username);
  const databaseRef=(databaseUser.match(/^postgres\.([a-z0-9]+)(?::|$)/)||[])[1];
  assert.equal(supabaseRef,expectedProject,'Supabase URL points to the main HMS project');
  assert.equal(databaseRef,expectedProject,'DATABASE_URL points to the main HMS project');
  assert.equal(databaseRef,supabaseRef,'Supabase and PostgreSQL project references agree');
  const host=database.hostname;
  const ca=fs.readFileSync(path.join(root,'.local-certs','prod-ca-2021.crt'),'utf8');
  assert.match(ca,/-----BEGIN CERTIFICATE-----/,'trusted CA exists and is readable');
  return { connectionString:database.href,host,ca };
}

function createClient(config) {
  return new Client({
    connectionString:config.connectionString,
    ssl:{ca:config.ca,rejectUnauthorized:true,servername:config.host},
    connectionTimeoutMillis:20000,
    statement_timeout:90000,
  });
}

async function expectFailure(client,sql,values=[],expectedCodes=['23514','23503','23505']) {
  await client.query('SAVEPOINT supplier_expected_failure');
  let failure;
  try { await client.query(sql,values); } catch(error) { failure=error; }
  await client.query('ROLLBACK TO SAVEPOINT supplier_expected_failure');
  await client.query('RELEASE SAVEPOINT supplier_expected_failure');
  assert.ok(failure,'expected database invariant rejected the write');
  assert.ok(expectedCodes.includes(failure.code),`expected a constraint error; received ${failure.code}`);
  return failure;
}

async function insertSupplier(client,organizationId,{code,name,status='active'}={}) {
  const result=await client.query(`INSERT INTO hms.suppliers(organization_id,code,name,status)
    VALUES($1,$2,$3,$4) RETURNING id::text`,[organizationId,code,name,status]);
  return result.rows[0].id;
}

async function getOrganizations(client) {
  const rows=(await client.query('SELECT id::text,name FROM hms.organizations ORDER BY name')).rows;
  return Object.fromEntries(rows.map(row=>[row.name,row.id]));
}

async function getRoleSnapshot(client) {
  return (await client.query(`SELECT r.code,o.name organization,
      coalesce(array_agg(DISTINCT p.code ORDER BY p.code) FILTER(WHERE p.code IS NOT NULL),ARRAY[]::text[]) permissions,
      md5(coalesce(string_agg(DISTINCT p.code,',' ORDER BY p.code) FILTER(WHERE p.code NOT LIKE 'suppliers.%'),'')) unrelated_fingerprint
    FROM hms.roles r LEFT JOIN hms.organizations o ON o.id=r.organization_id
    LEFT JOIN hms.role_permissions rp ON rp.role_id=r.id LEFT JOIN hms.permissions p ON p.id=rp.permission_id
    GROUP BY r.code,o.name ORDER BY o.name,r.code`)).rows;
}

const userRoleSql=`SELECT count(*)::int count,md5(coalesce(string_agg(
  md5(concat_ws('|',id::text,user_id::text,role_id::text,coalesce(facility_id::text,''),coalesce(department_id::text,''),active::text,coalesce(starts_at::text,''),coalesce(ends_at::text,''))),
  ',' ORDER BY md5(concat_ws('|',id::text,user_id::text,role_id::text,coalesce(facility_id::text,''),coalesce(department_id::text,''),active::text,coalesce(starts_at::text,''),coalesce(ends_at::text,'')))
),'')) fingerprint FROM hms.user_roles`;

test('Supplier schema, tenant/RBAC boundaries, main-HMS data and postflight',{skip:mainHmsDatabaseTestSkip('SUPPLIERS_DB_VERIFY')},async()=>{
  const config=readEnvironment();const client=createClient(config);
  try {
    await client.connect();await client.query('BEGIN TRANSACTION READ ONLY');
    const identity=(await client.query(`SELECT current_database() database_name,current_user database_user,version() postgres_version,current_setting('transaction_read_only') read_only`)).rows[0];
    assert.equal(identity.database_name,'postgres');assert.equal(identity.database_user,'postgres');assert.equal(identity.read_only,'on');
    const organizations=await getOrganizations(client);
    assert.deepEqual(Object.keys(organizations),['Hargeisa Group Hospital','Test Hospital','Test Hospital B']);
    const columns=(await client.query(`SELECT column_name FROM information_schema.columns WHERE table_schema='hms' AND table_name='suppliers'`)).rows.map(row=>row.column_name);
    for(const name of ['id','organization_id','code','name','contact_person','phone','email','address','tax_number','status','metadata','created_at','updated_at','created_by','updated_by'])assert.ok(columns.includes(name),`Supplier column ${name} exists`);
    const constraints=(await client.query(`SELECT conname,convalidated FROM pg_constraint WHERE conrelid IN ('hms.suppliers'::regclass,'hms.purchase_orders'::regclass,'hms.expenses'::regclass)`)).rows;
    for(const name of ['suppliers_name_nonblank_check','suppliers_code_nonblank_check','suppliers_status_check','suppliers_created_by_fkey','suppliers_updated_by_fkey','purchase_orders_supplier_tenant_fkey','expenses_supplier_tenant_fkey'])assert.ok(constraints.some(row=>row.conname===name&&row.convalidated),`${name} is validated`);
    const indexNames=(await client.query(`SELECT indexname FROM pg_indexes WHERE schemaname='hms' AND tablename='suppliers'`)).rows.map(row=>row.indexname);
    for(const name of ['suppliers_organization_normalized_name_key','suppliers_organization_normalized_code_key','idx_suppliers_organization_status_name'])assert.ok(indexNames.includes(name),`${name} exists`);
    const supplierByOrganization=(await client.query(`SELECT o.name,count(s.id)::int total,count(s.id) FILTER(WHERE s.status='active')::int active,count(s.id) FILTER(WHERE s.status='inactive')::int inactive
      FROM hms.organizations o LEFT JOIN hms.suppliers s ON s.organization_id=o.id GROUP BY o.id,o.name ORDER BY o.name`)).rows;
    assert.deepEqual(supplierByOrganization.map(row=>[row.name,row.total,row.active,row.inactive]),[
      ['Hargeisa Group Hospital',0,0,0],['Test Hospital',0,0,0],['Test Hospital B',0,0,0],
    ]);
    assert.equal((await client.query(`SELECT count(*)::int n FROM hms.permissions WHERE code LIKE 'suppliers.%'`)).rows[0].n,5);
    const grants=(await client.query(`SELECT o.name organization,r.code role_code,p.code permission_code FROM hms.role_permissions rp
      JOIN hms.roles r ON r.id=rp.role_id JOIN hms.organizations o ON o.id=r.organization_id
      JOIN hms.permissions p ON p.id=rp.permission_id WHERE p.code LIKE 'suppliers.%' ORDER BY 1,2,3`)).rows;
    assert.equal(grants.length,14);
    for(const [role,codes] of Object.entries(expectedGrants))assert.deepEqual(grants.filter(row=>row.organization==='Hargeisa Group Hospital'&&row.role_code===role).map(row=>row.permission_code),codes);
    assert.ok(grants.every(row=>row.organization==='Hargeisa Group Hospital'&&Object.hasOwn(expectedGrants,row.role_code)),'clinical roles and other organizations have no Supplier grants');
    for(const role of await getRoleSnapshot(client))assert.equal(role.unrelated_fingerprint,roleFingerprints[`${role.organization}|${role.code}`],`unrelated permissions remain unchanged for ${role.organization}/${role.code}`);
    const userRoles=(await client.query(userRoleSql)).rows[0];assert.equal(userRoles.count,5);assert.equal(userRoles.fingerprint,'b2fc094363c016a983bb62b560997c43');
    const rls=(await client.query(`SELECT relname,relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms' AND relname=ANY(ARRAY['suppliers','inventory_batches','purchase_orders','goods_receipts']) ORDER BY relname`)).rows;
    assert.ok(rls.length===4&&rls.every(row=>row.relrowsecurity===false),'no RLS was added');
    const counts={};for(const table of ['inventory_items','inventory_locations','inventory_batches','stock_balances','stock_transactions','stock_requisitions','stock_requisition_items','purchase_orders','purchase_order_items','goods_receipts','goods_receipt_items','expenses'])counts[table]=(await client.query(`SELECT count(*)::int n FROM hms.${table}`)).rows[0].n;
    assert.equal(counts.inventory_items,1);assert.equal(counts.inventory_batches,0);assert.equal(counts.purchase_orders,0);assert.equal(counts.goods_receipts,0);assert.equal(counts.expenses,0);
    const asset=(await client.query(`SELECT o.name organization,coalesce(to_jsonb(am)->>'status','<null>') status,count(*)::int count FROM hms.asset_maintenance am JOIN hms.assets a ON a.id=am.asset_id JOIN hms.organizations o ON o.id=a.organization_id GROUP BY o.name,to_jsonb(am)->>'status' ORDER BY 1,2`)).rows;
    assert.deepEqual(asset,[{organization:'Test Hospital B',status:'scheduled',count:1}]);
    await client.query('ROLLBACK');
  } finally { await client.end(); }
});

test('Supplier DB constraints preserve tenant and active-selection rules within a rolled-back synthetic fixture',{skip:mainHmsDatabaseTestSkip('SUPPLIERS_DB_VERIFY')},async()=>{
  const config=readEnvironment();const client=createClient(config);const marker=`synthetic supplier test ${randomUUID()}`;
  try {
    await client.connect();await client.query('BEGIN');
    const orgs=await getOrganizations(client),a=orgs['Hargeisa Group Hospital'],b=orgs['Test Hospital B'];
    const code=`SUP-TEST-${randomUUID()}`;
    const supplierA=await insertSupplier(client,a,{code:`${code}-A`,name:`${marker} A`});
    const supplierB=await insertSupplier(client,b,{code:`${code}-B`,name:`${marker} B`});
    const inactiveSupplier=await insertSupplier(client,b,{code:`${code}-I`,name:`${marker} inactive`,status:'inactive'});
    await expectFailure(client,`INSERT INTO hms.suppliers(organization_id,code,name) VALUES($1,$2,$3)`,[a,`${code}-DUP`,`${marker.toUpperCase()} A`],['23505']);
    await expectFailure(client,`INSERT INTO hms.suppliers(organization_id,code,name) VALUES($1,$2,$3)`,[a,`${code}-A`.toLowerCase(),`${marker} different name`],['23505']);
    await expectFailure(client,`INSERT INTO hms.suppliers(organization_id,code,name,status) VALUES($1,$2,$3,'paused')`,[a,`${code}-BAD`,`${marker} invalid status`],['23514']);

    const itemA=(await client.query(`INSERT INTO hms.inventory_items(organization_id,code,name,item_type,unit_of_measure)
      VALUES($1,$2,$3,'OTHER','each') RETURNING id::text`,[a,`${code}-ITEM-A`,`${marker} inventory A`])).rows[0].id;
    const itemB=(await client.query(`INSERT INTO hms.inventory_items(organization_id,code,name,item_type,unit_of_measure)
      VALUES($1,$2,$3,'OTHER','each') RETURNING id::text`,[b,`${code}-ITEM-B`,`${marker} inventory B`])).rows[0].id;
    const batch=(await client.query(`INSERT INTO hms.inventory_batches(item_id,supplier_id,batch_number)
      VALUES($1,$2,$3) RETURNING id::text`,[itemB,supplierB,`${code}-BATCH`])).rows[0].id;
    await expectFailure(client,`INSERT INTO hms.inventory_batches(item_id,supplier_id,batch_number) VALUES($1,$2,$3)`,[itemA,supplierB,`${code}-CROSS`]);
    await expectFailure(client,`INSERT INTO hms.inventory_batches(item_id,supplier_id,batch_number) VALUES($1,$2,$3)`,[itemB,inactiveSupplier,`${code}-INACTIVE`]);

    const validPo=(await client.query(`INSERT INTO hms.purchase_orders(organization_id,supplier_id,po_number)
      VALUES($1,$2,$3) RETURNING id::text`,[a,supplierA,`${code}-PO-A`])).rows[0].id;
    await expectFailure(client,`INSERT INTO hms.purchase_orders(organization_id,supplier_id,po_number) VALUES($1,$2,$3)`,[a,supplierB,`${code}-PO-X`]);
    await expectFailure(client,`INSERT INTO hms.purchase_orders(organization_id,supplier_id,po_number) VALUES($1,$2,$3)`,[b,inactiveSupplier,`${code}-PO-I`]);

    const facilityA=(await client.query(`INSERT INTO hms.facilities(organization_id,code,name,active,metadata)
      VALUES($1,$2,$3,true,'{}'::jsonb) RETURNING id::text`,[a,`${code}-FAC-A`,`${marker} synthetic facility A`])).rows[0].id;
    const facilityB=(await client.query(`INSERT INTO hms.facilities(organization_id,code,name,active,metadata)
      VALUES($1,$2,$3,true,'{}'::jsonb) RETURNING id::text`,[b,`${code}-FAC-B`,`${marker} synthetic facility B`])).rows[0].id;
    const locationA=(await client.query(`INSERT INTO hms.inventory_locations(facility_id,name,active)
      VALUES($1,$2,true) RETURNING id::text`,[facilityA,`${marker} location A`])).rows[0].id;
    const locationB=(await client.query(`INSERT INTO hms.inventory_locations(facility_id,name,active)
      VALUES($1,$2,true) RETURNING id::text`,[facilityB,`${marker} location B`])).rows[0].id;
    await client.query(`INSERT INTO hms.goods_receipts(inventory_location_id,receipt_number,purchase_order_id,supplier_id)
      VALUES($1,$2,$3,$4)`,[locationA,`${code}-GR-A`,validPo,supplierA]);
    await expectFailure(client,`INSERT INTO hms.goods_receipts(inventory_location_id,receipt_number,supplier_id) VALUES($1,$2,$3)`,[locationA,`${code}-GR-X`,supplierB]);
    await expectFailure(client,`INSERT INTO hms.goods_receipts(inventory_location_id,receipt_number,purchase_order_id) VALUES($1,$2,$3)`,[locationB,`${code}-GR-PO-X`,validPo]);
    await expectFailure(client,`INSERT INTO hms.goods_receipts(inventory_location_id,receipt_number,supplier_id) VALUES($1,$2,$3)`,[locationB,`${code}-GR-I`,inactiveSupplier]);

    await client.query(`UPDATE hms.suppliers SET status='inactive' WHERE id=$1`,[supplierB]);
    await client.query(`UPDATE hms.inventory_batches SET supplier_id=$2 WHERE id=$1`,[batch,supplierB]);
    const historical=(await client.query(`SELECT count(*)::int n FROM hms.inventory_batches WHERE id=$1 AND supplier_id=$2`,[batch,supplierB])).rows[0].n;
    assert.equal(historical,1,'deactivation leaves the historical batch reference intact');
    await client.query('ROLLBACK');
    const count=(await client.query(`SELECT count(*)::int n FROM hms.suppliers WHERE name ILIKE $1`,[`%${marker}%`])).rows[0].n;
    assert.equal(count,0,'rolled-back synthetic suppliers leave no fixture rows');
  } catch(error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally { await client.end(); }
});

test('Concurrent duplicate Supplier names serialize and concurrent status changes retain valid state',{skip:mainHmsDatabaseTestSkip('SUPPLIERS_DB_VERIFY')},async()=>{
  const config=readEnvironment(),first=createClient(config),second=createClient(config),cleanup=createClient(config);
  const orgIdHolder=createClient(config);let supplierId;let orgId;let firstOpen=false;let secondOpen=false;
  const marker=`synthetic concurrent supplier ${randomUUID()}`;const code=`SUP-CONC-${randomUUID()}`;
  try {
    await orgIdHolder.connect();await orgIdHolder.query('BEGIN TRANSACTION READ ONLY');orgId=(await orgIdHolder.query(`SELECT id::text FROM hms.organizations WHERE name='Hargeisa Group Hospital'`)).rows[0].id;await orgIdHolder.query('ROLLBACK');await orgIdHolder.end();
    await first.connect();await second.connect();
    await first.query('BEGIN');firstOpen=true;await second.query('BEGIN');secondOpen=true;
    const inserted=await first.query(`INSERT INTO hms.suppliers(organization_id,code,name) VALUES($1,$2,$3) RETURNING id::text`,[orgId,`${code}-A`,marker]);supplierId=inserted.rows[0].id;
    const contender=second.query(`INSERT INTO hms.suppliers(organization_id,code,name) VALUES($1,$2,$3)`,[orgId,`${code}-B`,marker.toUpperCase()]);
    await new Promise(resolve=>setTimeout(resolve,100));
    await first.query('COMMIT');firstOpen=false;
    await assert.rejects(contender,error=>error.code==='23505');
    await second.query('ROLLBACK');secondOpen=false;

    await first.query('BEGIN');firstOpen=true;await second.query('BEGIN');secondOpen=true;
    await first.query(`UPDATE hms.suppliers SET status='inactive' WHERE id=$1`,[supplierId]);
    const next=second.query(`UPDATE hms.suppliers SET status='active' WHERE id=$1`,[supplierId]);
    await new Promise(resolve=>setTimeout(resolve,100));
    await first.query('COMMIT');firstOpen=false;
    await next;await second.query('COMMIT');secondOpen=false;
    const status=(await first.query(`SELECT status FROM hms.suppliers WHERE id=$1`,[supplierId])).rows[0].status;
    assert.ok(['active','inactive'].includes(status));
  } finally {
    if(firstOpen)try{await first.query('ROLLBACK');}catch{}
    if(secondOpen)try{await second.query('ROLLBACK');}catch{}
    try { await cleanup.connect();if(supplierId)await cleanup.query(`DELETE FROM hms.suppliers WHERE id=$1`,[supplierId]); } finally { await cleanup.end(); }
    try { await first.end(); } catch {}
    try { await second.end(); } catch {}
    try { await orgIdHolder.end(); } catch {}
  }
});

test('Final Supplier regression postflight leaves no synthetic rows and preserves downstream aggregates',{skip:mainHmsDatabaseTestSkip('SUPPLIERS_DB_VERIFY')},async()=>{
  const config=readEnvironment(),client=createClient(config);
  try {
    await client.connect();await client.query('BEGIN TRANSACTION READ ONLY');
    assert.equal((await client.query(`SELECT current_setting('transaction_read_only') read_only`)).rows[0].read_only,'on');
    const suppliers=(await client.query(`SELECT count(*)::int count FROM hms.suppliers`)).rows[0].count;
    assert.equal(suppliers,0,'all Supplier test data has been rolled back or cleaned');
    const tables={};for(const table of ['inventory_items','inventory_locations','inventory_batches','stock_balances','stock_transactions','stock_requisitions','stock_requisition_items','purchase_orders','purchase_order_items','goods_receipts','goods_receipt_items','expenses'])tables[table]=(await client.query(`SELECT count(*)::int n FROM hms.${table}`)).rows[0].n;
    assert.deepEqual(tables,{inventory_items:1,inventory_locations:0,inventory_batches:0,stock_balances:0,stock_transactions:0,stock_requisitions:0,stock_requisition_items:0,purchase_orders:0,purchase_order_items:0,goods_receipts:0,goods_receipt_items:0,expenses:0});
    const asset=(await client.query(`SELECT o.name organization,coalesce(to_jsonb(am)->>'status','<null>') status,count(*)::int count FROM hms.asset_maintenance am JOIN hms.assets a ON a.id=am.asset_id JOIN hms.organizations o ON o.id=a.organization_id GROUP BY o.name,to_jsonb(am)->>'status' ORDER BY 1,2`)).rows;
    assert.deepEqual(asset,[{organization:'Test Hospital B',status:'scheduled',count:1}]);
    await client.query('ROLLBACK');
  } finally { await client.end(); }
});
