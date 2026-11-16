import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Client } from 'pg';
import { fileURLToPath } from 'node:url';
import { mainHmsDatabaseTestSkip } from './helpers/main-hms-db-opt-in.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const expectedRef='urcwaqwiqsoiomqovxrf';
const permissions=[
  'purchase_orders.read','purchase_orders.create','purchase_orders.update','purchase_orders.submit','purchase_orders.approve','purchase_orders.reject','purchase_orders.cancel',
  'goods_receipts.read','goods_receipts.create','goods_receipts.update','goods_receipts.post','goods_receipts.cancel',
];
const prePermissionRoleFingerprints={
  'Hargeisa Group Hospital/admin':'6fccb2520139007ed71969b26bfb688f',
  'Hargeisa Group Hospital/billing-officer':'61a6c07a52595cb1ffc873c5fa9daeb7',
  'Hargeisa Group Hospital/cashier':'5caecfcc0935af2d2d6161d07130ba58',
  'Hargeisa Group Hospital/doctor':'e61fdb59bd7e73f3832a3cc2faabd3e8',
  'Hargeisa Group Hospital/finance-manager':'731ba7fa0ceefa8ce71f5aa5afa9d3d1',
  'Hargeisa Group Hospital/laboratory-technician':'a4d6aa7fd0639d892daa664cc0c6219d',
  'Hargeisa Group Hospital/laboratory-verifier':'f8cbf1234a90ce282e438bc60003bcfe',
  'Hargeisa Group Hospital/nurse':'d5e167cc268b7a91171d1e17ac2ac6b1',
  'Test Hospital B/b-admin':'e9b91717d35e4f88bedcc91fbcd1bd64',
};

function readEnv(){
  const entries=new Map();
  for(const line of fs.readFileSync(path.join(root,'.env.local'),'utf8').split(/\r?\n/)){
    const value=line.trim();if(!value||value.startsWith('#'))continue;
    const index=value.indexOf('=');if(index>0)entries.set(value.slice(0,index).trim(),value.slice(index+1).trim().replace(/^['"]|['"]$/g,''));
  }
  const supabaseUrl=new URL(entries.get('SUPABASE_URL'));
  const databaseUrl=new URL(entries.get('DATABASE_URL'));
  assert.equal(supabaseUrl.hostname.split('.')[0],expectedRef,'Supabase URL remains the verified main HMS project');
  assert.equal(decodeURIComponent(databaseUrl.username),`postgres.${expectedRef}`,'DATABASE_URL remains the verified main HMS project');
  assert.equal(supabaseUrl.hostname.split('.')[0],decodeURIComponent(databaseUrl.username).split('.')[1]);
  const caPath=path.join(root,'.local-certs','prod-ca-2021.crt');
  assert.ok(fs.existsSync(caPath),'trusted CA exists');
  const ca=fs.readFileSync(caPath,'utf8');assert.match(ca,/-----BEGIN CERTIFICATE-----/);
  return new Client({connectionString:databaseUrl.href,ssl:{ca,rejectUnauthorized:true,servername:databaseUrl.hostname},connectionTimeoutMillis:20000,statement_timeout:90000});
}

async function expectFailure(client,callback,message){
  const savepoint=`expected_failure_${randomUUID().replaceAll('-','')}`;
  await client.query(`SAVEPOINT ${savepoint}`);
  let failure;
  try{await callback();}catch(error){failure=error;}
  await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
  await client.query(`RELEASE SAVEPOINT ${savepoint}`);
  assert.ok(failure,message);
  return failure;
}

async function insertAudit(client,actor,organizationId,action,entityType,entityId,newValues={}){
  await client.query(`INSERT INTO hms.audit_logs(organization_id,user_id,action,entity_type,entity_id,new_values)
    VALUES($1,$2,$3,$4,$5,$6::jsonb)`,[organizationId,actor.appUserId,action,entityType,entityId,JSON.stringify(newValues)]);
}

async function fixturePost(client,context,receipt,lines,quantity){
  const line=lines[0];
  await client.query(`INSERT INTO hms.stock_balances(item_id,inventory_location_id,batch_id,quantity_on_hand,quantity_reserved)
    VALUES($1,$2,$3,0,0) ON CONFLICT(item_id,inventory_location_id,batch_id) DO NOTHING`,[context.item.id,context.location.id,line.batch_id]);
  await client.query(`UPDATE hms.stock_balances SET quantity_on_hand=quantity_on_hand+$4::numeric,updated_at=now()
    WHERE item_id=$1 AND inventory_location_id=$2 AND batch_id IS NOT DISTINCT FROM $3::uuid`,[context.item.id,context.location.id,line.batch_id,quantity]);
  const stock=await client.query(`INSERT INTO hms.stock_transactions(item_id,batch_id,from_location_id,to_location_id,transaction_type,quantity,unit_cost,
    reference_type,reference_id,reason,performed_by_user_id,metadata)
    VALUES($1,$2,NULL,$3,'RECEIVE',$4::numeric,$5::numeric,'procurement_receipt_item',$6,$7,$8,'{}'::jsonb) RETURNING id`,
  [context.item.id,line.batch_id,context.location.id,quantity,'0.10',line.id,`Goods Receipt ${receipt.receipt_number}`,context.actor.appUserId]);
  await insertAudit(client,context.actor,context.organizationId,'STOCK_RECEIVED','stock_transactions',stock.rows[0].id,{receiptItemId:line.id,quantity});
  await client.query(`UPDATE hms.goods_receipts SET status='posted',posted_by_user_id=$3,posted_at=now() WHERE organization_id=$1 AND id=$2`,[context.organizationId,receipt.id,context.actor.appUserId]);
  await client.query(`UPDATE hms.purchase_order_items poi SET quantity_received=coalesce((
    SELECT sum(gri.quantity_received) FROM hms.goods_receipt_items gri JOIN hms.goods_receipts gr ON gr.id=gri.goods_receipt_id
    WHERE gr.status='posted' AND gri.purchase_order_item_id=poi.id
  ),0) WHERE poi.organization_id=$1 AND poi.id=$2`,[context.organizationId,line.purchase_order_item_id]);
  await insertAudit(client,context.actor,context.organizationId,'goods_receipt.posted','goods_receipt',receipt.id,{status:'posted'});
}

test('Procurement main-HMS postflight and rollback-only workflow integration', {skip:mainHmsDatabaseTestSkip('PROCUREMENT_DB_VERIFY')}, async()=>{
  const client=readEnv();
  let opened=false;
  try{
    await client.connect();
    await client.query('BEGIN TRANSACTION READ ONLY');opened=true;
    const identity=(await client.query(`SELECT current_database() database_name,current_user user_name,version() version,current_setting('transaction_read_only') read_only`)).rows[0];
    assert.equal(identity.database_name,'postgres');assert.equal(identity.user_name,'postgres');assert.match(identity.version,/PostgreSQL 17/);assert.equal(identity.read_only,'on');
    const orgs=(await client.query('SELECT name FROM hms.organizations ORDER BY name')).rows.map(row=>row.name);
    assert.deepEqual(orgs,['Hargeisa Group Hospital','Test Hospital','Test Hospital B']);
    const tables=(await client.query(`SELECT tablename FROM pg_tables WHERE schemaname='hms' AND tablename=ANY($1::text[]) ORDER BY tablename`,[
      ['procurement_document_counters','purchase_orders','purchase_order_items','goods_receipts','goods_receipt_items','suppliers'],
    ])).rows.map(row=>row.tablename);
    assert.deepEqual(tables,['goods_receipt_items','goods_receipts','procurement_document_counters','purchase_order_items','purchase_orders','suppliers']);
    const expectedIndexes=['idx_purchase_orders_org_status_ordered','idx_purchase_orders_org_supplier_ordered','idx_purchase_order_items_org_order','goods_receipts_org_number_key','idx_goods_receipts_org_status_received','goods_receipt_items_receipt_po_item_key','stock_transactions_procurement_receipt_item_key'];
    const indexes=(await client.query('SELECT indexname FROM pg_indexes WHERE schemaname=\'hms\' AND indexname=ANY($1::text[]) ORDER BY indexname',[expectedIndexes])).rows.map(row=>row.indexname);
    assert.deepEqual(indexes,[...expectedIndexes].sort());
    const workflowConstraints=(await client.query(`SELECT conname FROM pg_constraint WHERE connamespace='hms'::regnamespace AND conname=ANY($1::text[]) AND convalidated ORDER BY conname`,[[
      'purchase_orders_facility_tenant_fkey','purchase_orders_department_facility_fkey','purchase_orders_status_check','purchase_orders_currency_check',
      'purchase_order_items_org_order_fkey','purchase_order_items_org_item_fkey','purchase_order_items_amounts_check',
      'goods_receipts_org_po_fkey','goods_receipts_org_supplier_fkey','goods_receipts_status_check','goods_receipt_items_receipt_tenant_fkey',
      'goods_receipt_items_po_item_tenant_fkey','goods_receipt_items_item_tenant_fkey','goods_receipt_items_quantity_check',
    ]])).rows.map(row=>row.conname);
    assert.equal(workflowConstraints.length,14);
    const unvalidated=(await client.query(`SELECT count(*)::int count FROM pg_constraint WHERE connamespace='hms'::regnamespace AND (conname LIKE 'procurement_%' OR conname LIKE 'purchase_orders_%' OR conname LIKE 'purchase_order_items_%' OR conname LIKE 'goods_receipts_%' OR conname LIKE 'goods_receipt_items_%') AND NOT convalidated`)).rows[0].count;
    assert.equal(unvalidated,0);
    const rls=(await client.query(`SELECT count(*)::int count FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms'
      AND c.relname=ANY($1::text[]) AND (c.relrowsecurity OR c.relforcerowsecurity)`,[[
      'purchase_orders','purchase_order_items','goods_receipts','goods_receipt_items','procurement_document_counters',
    ]])).rows[0].count;
    assert.equal(rls,0);
    const actualPermissions=(await client.query('SELECT code FROM hms.permissions WHERE code=ANY($1::text[]) ORDER BY code',[permissions])).rows.map(row=>row.code);
    assert.deepEqual(actualPermissions,[...permissions].sort());
    const grants=(await client.query(`SELECT o.name organization,r.code role_code,p.code permission_code FROM hms.role_permissions rp
      JOIN hms.roles r ON r.id=rp.role_id JOIN hms.organizations o ON o.id=r.organization_id JOIN hms.permissions p ON p.id=rp.permission_id
      WHERE p.code=ANY($1::text[]) ORDER BY 1,2,3`,[permissions])).rows;
    assert.equal(grants.length,20);
    assert.equal(grants.filter(row=>row.organization==='Hargeisa Group Hospital'&&row.role_code==='admin').length,12);
    assert.equal(grants.filter(row=>row.organization==='Hargeisa Group Hospital'&&row.role_code==='finance-manager').length,8);
    assert.equal(grants.filter(row=>row.organization!=='Hargeisa Group Hospital').length,0);
    assert.equal(grants.filter(row=>!['admin','finance-manager'].includes(row.role_code)).length,0);
    const roleFingerprints=(await client.query(`SELECT o.name organization,r.code,md5(coalesce(string_agg(DISTINCT p.code,',' ORDER BY p.code) FILTER(WHERE p.code NOT LIKE 'purchase_orders.%' AND p.code NOT LIKE 'goods_receipts.%'),'')) fingerprint
      FROM hms.roles r JOIN hms.organizations o ON o.id=r.organization_id LEFT JOIN hms.role_permissions rp ON rp.role_id=r.id LEFT JOIN hms.permissions p ON p.id=rp.permission_id
      GROUP BY o.name,r.code ORDER BY o.name,r.code`)).rows;
    assert.equal(roleFingerprints.length,9);
    for(const role of roleFingerprints) assert.equal(role.fingerprint,prePermissionRoleFingerprints[`${role.organization}/${role.code}`]);
    const userRole=(await client.query(`SELECT count(*)::int count,md5(coalesce(string_agg(row_hash,',' ORDER BY row_hash),'')) fingerprint FROM
      (SELECT md5(concat_ws('|',id::text,user_id::text,role_id::text,coalesce(facility_id::text,''),coalesce(department_id::text,''),active::text,coalesce(starts_at::text,''),coalesce(ends_at::text,''))) row_hash FROM hms.user_roles) u`)).rows[0];
    assert.equal(userRole.count,5);assert.equal(userRole.fingerprint,'b2fc094363c016a983bb62b560997c43');
    const baseline=(await client.query(`SELECT (SELECT count(*)::int FROM hms.purchase_orders) po,(SELECT count(*)::int FROM hms.purchase_order_items) poi,
      (SELECT count(*)::int FROM hms.goods_receipts) gr,(SELECT count(*)::int FROM hms.goods_receipt_items) gri,
      (SELECT count(*)::int FROM hms.suppliers) suppliers,(SELECT count(*)::int FROM hms.inventory_items) items,
      (SELECT count(*)::int FROM hms.inventory_locations) locations,(SELECT count(*)::int FROM hms.inventory_batches) batches,
      (SELECT count(*)::int FROM hms.stock_balances) balances,(SELECT count(*)::int FROM hms.stock_transactions) transactions,
      (SELECT count(*)::int FROM hms.expenses) expenses`)).rows[0];
    assert.deepEqual(baseline,{po:0,poi:0,gr:0,gri:0,suppliers:1,items:1,locations:0,batches:0,balances:0,transactions:0,expenses:0});
    await client.query('ROLLBACK');opened=false;

    // All workflow fixtures below exist only inside this transaction and are
    // rolled back; the one existing Supplier and Inventory item are read-only.
    await client.query('BEGIN');opened=true;
    const contextResult=await client.query(`SELECT o.id organization_id,
      (SELECT id FROM hms.suppliers WHERE organization_id=o.id AND status='active' ORDER BY id LIMIT 1) supplier_id,
      (SELECT id FROM hms.facilities WHERE organization_id=o.id AND active=true ORDER BY id LIMIT 1) facility_id,
      (SELECT id FROM hms.inventory_items WHERE organization_id=o.id AND active=true ORDER BY id LIMIT 1) item_id,
      (SELECT track_batch FROM hms.inventory_items WHERE organization_id=o.id AND active=true ORDER BY id LIMIT 1) track_batch,
      (SELECT track_expiry FROM hms.inventory_items WHERE organization_id=o.id AND active=true ORDER BY id LIMIT 1) track_expiry,
      (SELECT u.id FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=o.id WHERE u.status='active' AND u.auth_user_id IS NOT NULL ORDER BY s.id LIMIT 1) actor_id
      FROM hms.organizations o WHERE o.name='Hargeisa Group Hospital'`);
    const c=contextResult.rows[0];
    assert.ok(c?.organization_id&&c.supplier_id&&c.facility_id&&c.item_id&&c.actor_id,'temporary workflow fixture anchors exist');
    const actorAuth=(await client.query('SELECT auth_user_id FROM hms.app_users WHERE id=$1',[c.actor_id])).rows[0]?.auth_user_id;
    assert.ok(actorAuth,'existing synthetic development account can be resolved for audit in transaction');
    const context={organizationId:c.organization_id,actor:{appUserId:c.actor_id,authUserId:actorAuth},item:{id:c.item_id,trackBatch:c.track_batch,trackExpiry:c.track_expiry}};
    const location=(await client.query(`INSERT INTO hms.inventory_locations(facility_id,code,name,inventory_location_type,active)
      VALUES($1,$2,$3,NULL,true) RETURNING id`,[c.facility_id,`PROC-TEMP-${randomUUID().slice(0,8)}`,`Synthetic Procurement Rollback ${randomUUID().slice(0,8)}`])).rows[0];
    context.location=location;

    const order=async()=>{
      const number=(await client.query("SELECT hms.next_procurement_document_number($1,'PO') value",[c.organization_id])).rows[0].value;
      return (await client.query(`INSERT INTO hms.purchase_orders(organization_id,facility_id,supplier_id,po_number,status,ordered_at,currency,
        subtotal,discount_amount,tax_amount,total_amount,created_by,notes)
        VALUES($1,$2,$3,$4,'draft',now(),'USD',0,0,0,0,$5,'Synthetic rollback-only integration fixture') RETURNING *`,
      [c.organization_id,c.facility_id,c.supplier_id,number,c.actor_id])).rows[0];
    };
    const addOrderItem=async(po,quantity='10.000')=>(await client.query(`INSERT INTO hms.purchase_order_items(organization_id,purchase_order_id,item_id,quantity,unit_cost,discount_amount,tax_amount,line_total)
      VALUES($1,$2,$3,$4::numeric,'0.10','0.01','0.02',0) RETURNING *`,[c.organization_id,po.id,c.item_id,quantity])).rows[0];
    const mainOrder=await order();
    const item=await addOrderItem(mainOrder);
    assert.equal(String(item.line_total),'1.01','PostgreSQL computes exact decimal line totals');
    const totals=(await client.query('SELECT subtotal::text,discount_amount::text,tax_amount::text,total_amount::text FROM hms.purchase_orders WHERE id=$1',[mainOrder.id])).rows[0];
    assert.equal(totals.subtotal,'1.00');assert.equal(totals.discount_amount,'0.01');assert.equal(totals.tax_amount,'0.02');assert.equal(totals.total_amount,'1.01');
    await expectFailure(client,()=>client.query(`UPDATE hms.purchase_orders SET status='approved',approved_by=$3,approved_at=now() WHERE organization_id=$1 AND id=$2`,[c.organization_id,mainOrder.id,c.actor_id]),'draft Purchase Order cannot skip submission');
    await client.query(`UPDATE hms.purchase_orders SET status='submitted',submitted_by_user_id=$3,submitted_at=now() WHERE organization_id=$1 AND id=$2`,[c.organization_id,mainOrder.id,c.actor_id]);
    await expectFailure(client,()=>client.query('UPDATE hms.purchase_order_items SET unit_cost=0.20 WHERE id=$1',[item.id]),'submitted Purchase Order prices are immutable');
    await client.query(`UPDATE hms.purchase_orders SET status='approved',approved_by=$3,approved_at=now() WHERE organization_id=$1 AND id=$2`,[c.organization_id,mainOrder.id,c.actor_id]);

    let batchId=null;
    if(c.track_batch||c.track_expiry){
      batchId=(await client.query(`INSERT INTO hms.inventory_batches(item_id,supplier_id,batch_number,lot_number,manufactured_date,expiry_date,unit_cost)
        VALUES($1,$2,$3,$4,NULL,$5::date,'0.10') RETURNING id`,[c.item_id,c.supplier_id,`PROC-TEMP-${randomUUID().slice(0,8)}`,null,c.track_expiry?'2099-12-31':null])).rows[0].id;
    }
    const receipt=async(po,quantity)=>{
      const number=(await client.query("SELECT hms.next_procurement_document_number($1,'GR') value",[c.organization_id])).rows[0].value;
      const header=(await client.query(`INSERT INTO hms.goods_receipts(organization_id,purchase_order_id,supplier_id,inventory_location_id,receipt_number,status,received_by_user_id,received_at,created_by_user_id,notes)
        VALUES($1,$2,$3,$4,$5,'draft',$6,now(),$6,'Synthetic rollback-only integration fixture') RETURNING *`,[c.organization_id,po.id,c.supplier_id,location.id,number,c.actor_id])).rows[0];
      const line=(await client.query(`INSERT INTO hms.goods_receipt_items(organization_id,goods_receipt_id,purchase_order_item_id,item_id,batch_id,
        quantity_received,quantity_rejected,unit_cost)
        VALUES($1,$2,$3,$4,$5,$6::numeric,0,'0.10') RETURNING *`,[c.organization_id,header.id,item.id,c.item_id,batchId,quantity])).rows[0];
      return {header,line};
    };
    const first=await receipt(mainOrder,'4.000');
    await fixturePost(client,context,first.header,[first.line],'4.000');
    const partial=(await client.query('SELECT status FROM hms.purchase_orders WHERE id=$1',[mainOrder.id])).rows[0];
    await client.query(`UPDATE hms.purchase_orders SET status='partially_received' WHERE id=$1`,[mainOrder.id]);
    assert.equal((await client.query('SELECT status FROM hms.goods_receipts WHERE id=$1',[first.header.id])).rows[0].status,'posted');
    assert.equal((await client.query('SELECT quantity_received::text FROM hms.purchase_order_items WHERE id=$1',[item.id])).rows[0].quantity_received,'4.000');
    assert.equal((await client.query('SELECT quantity_on_hand::text FROM hms.stock_balances WHERE item_id=$1 AND inventory_location_id=$2',[c.item_id,location.id])).rows[0].quantity_on_hand,'4.000');
    assert.ok(partial,'PO remains queryable during receipt workflow');
    await expectFailure(client,()=>client.query('UPDATE hms.goods_receipts SET notes=\'changed\' WHERE id=$1',[first.header.id]),'posted Goods Receipt cannot be edited');
    await expectFailure(client,()=>client.query('DELETE FROM hms.goods_receipts WHERE id=$1',[first.header.id]),'posted Goods Receipt cannot be deleted');
    await expectFailure(client,()=>client.query(`INSERT INTO hms.stock_transactions(item_id,batch_id,to_location_id,transaction_type,quantity,unit_cost,reference_type,reference_id,performed_by_user_id)
      VALUES($1,$2,$3,'RECEIVE',4,'0.10','procurement_receipt_item',$4,$5)`,[c.item_id,batchId,location.id,first.line.id,c.actor_id]),'duplicate receipt stock movement is blocked');

    const tooMany=await receipt(mainOrder,'7.000');
    await expectFailure(client,async()=>{
      await client.query(`INSERT INTO hms.stock_transactions(item_id,batch_id,to_location_id,transaction_type,quantity,unit_cost,reference_type,reference_id,performed_by_user_id)
        VALUES($1,$2,$3,'RECEIVE',7,'0.10','procurement_receipt_item',$4,$5)`,[c.item_id,batchId,location.id,tooMany.line.id,c.actor_id]);
      await client.query(`UPDATE hms.stock_balances SET quantity_on_hand=quantity_on_hand+7 WHERE item_id=$1 AND inventory_location_id=$2 AND batch_id IS NOT DISTINCT FROM $3::uuid`,[c.item_id,location.id,batchId]);
      await client.query(`UPDATE hms.goods_receipts SET status='posted',posted_by_user_id=$3,posted_at=now() WHERE organization_id=$1 AND id=$2`,[c.organization_id,tooMany.header.id,c.actor_id]);
    },'over-receiving rolls back the movement and receipt post');
    assert.equal((await client.query('SELECT count(*)::int count FROM hms.stock_transactions WHERE reference_id=$1',[tooMany.line.id])).rows[0].count,0);
    assert.equal((await client.query('SELECT quantity_on_hand::text FROM hms.stock_balances WHERE item_id=$1 AND inventory_location_id=$2',[c.item_id,location.id])).rows[0].quantity_on_hand,'4.000');

    const second=await receipt(mainOrder,'6.000');
    await fixturePost(client,context,second.header,[second.line],'6.000');
    await client.query(`UPDATE hms.purchase_orders SET status='received' WHERE id=$1`,[mainOrder.id]);
    assert.equal((await client.query('SELECT status FROM hms.purchase_orders WHERE id=$1',[mainOrder.id])).rows[0].status,'received');
    assert.equal((await client.query('SELECT quantity_on_hand::text FROM hms.stock_balances WHERE item_id=$1 AND inventory_location_id=$2',[c.item_id,location.id])).rows[0].quantity_on_hand,'10.000');
    assert.equal((await client.query(`SELECT count(*)::int count FROM hms.audit_logs WHERE organization_id=$1 AND
      ((entity_type='goods_receipt' AND entity_id=ANY($2::uuid[])) OR (entity_type='stock_transactions' AND new_values->>'receiptItemId'=ANY($3::text[])))`,
    [c.organization_id,[first.header.id,second.header.id],[first.line.id,second.line.id]])).rows[0].count,4,'receipt/inventory audit records share the fixture transaction');

    const rejectedOrder=await order();await addOrderItem(rejectedOrder,'2.000');
    await client.query(`UPDATE hms.purchase_orders SET status='submitted',submitted_by_user_id=$3,submitted_at=now() WHERE organization_id=$1 AND id=$2`,[c.organization_id,rejectedOrder.id,c.actor_id]);
    await client.query(`UPDATE hms.purchase_orders SET status='rejected',rejected_by_user_id=$3,rejected_at=now(),rejection_reason='Synthetic rejection test' WHERE organization_id=$1 AND id=$2`,[c.organization_id,rejectedOrder.id,c.actor_id]);
    await expectFailure(client,()=>client.query(`UPDATE hms.purchase_orders SET status='approved',approved_by=$2,approved_at=now() WHERE id=$1`,[rejectedOrder.id,c.actor_id]),'rejected Purchase Order is terminal');

    const cancelledOrder=await order();
    await client.query(`UPDATE hms.purchase_orders SET status='cancelled',cancelled_by_user_id=$3,cancelled_at=now(),cancellation_reason='Synthetic cancellation test' WHERE organization_id=$1 AND id=$2`,[c.organization_id,cancelledOrder.id,c.actor_id]);
    await expectFailure(client,()=>client.query("UPDATE hms.purchase_orders SET status='submitted',submitted_by_user_id=$2,submitted_at=now() WHERE id=$1",[cancelledOrder.id,c.actor_id]),'cancelled Purchase Order is terminal');

    const otherOrg=(await client.query("SELECT id FROM hms.organizations WHERE name='Test Hospital' LIMIT 1")).rows[0].id;
    await expectFailure(client,async()=>{
      const foreignSupplier=(await client.query(`INSERT INTO hms.suppliers(organization_id,code,name,status,metadata)
        VALUES($1,$2,$3,'active','{}'::jsonb) RETURNING id`,[otherOrg,`PROC-TEMP-${randomUUID().slice(0,8)}`,`Synthetic tenant rollback ${randomUUID().slice(0,8)}`])).rows[0].id;
      await client.query(`INSERT INTO hms.purchase_orders(organization_id,facility_id,supplier_id,po_number,status,ordered_at,currency,created_by)
        VALUES($1,$2,$3,hms.next_procurement_document_number($1,'PO'),'draft',now(),'USD',$4)`,[c.organization_id,c.facility_id,foreignSupplier,c.actor_id]);
    },'cross-organization Supplier cannot be attached to a Hargeisa Purchase Order');

    // The enclosing rollback is the cleanup for every temporary location,
    // batch, order, receipt, movement, and audit row created above.
    await client.query('ROLLBACK');opened=false;
    await client.query('BEGIN TRANSACTION READ ONLY');opened=true;
    const after=(await client.query(`SELECT (SELECT count(*)::int FROM hms.purchase_orders) po,(SELECT count(*)::int FROM hms.purchase_order_items) poi,
      (SELECT count(*)::int FROM hms.goods_receipts) gr,(SELECT count(*)::int FROM hms.goods_receipt_items) gri,
      (SELECT count(*)::int FROM hms.procurement_document_counters) counters,(SELECT count(*)::int FROM hms.inventory_locations) locations,
      (SELECT count(*)::int FROM hms.inventory_batches) batches,(SELECT count(*)::int FROM hms.stock_balances) balances,
      (SELECT count(*)::int FROM hms.stock_transactions) transactions,(SELECT count(*)::int FROM hms.expenses) expenses`)).rows[0];
    assert.deepEqual(after,{po:0,poi:0,gr:0,gri:0,counters:0,locations:0,batches:0,balances:0,transactions:0,expenses:0});
    await client.query('ROLLBACK');opened=false;
  }finally{
    if(opened){try{await client.query('ROLLBACK');}catch{}}
    await client.end();
  }
});
