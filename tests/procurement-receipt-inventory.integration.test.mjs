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

test('procurement approval and goods receipt posting persist inventory and atomic audit history', {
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

      // Standalone process: services first load after DATABASE_URL points at the
      // helper-created target. No application URL provisions or selects the DB.
      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const procurement = await import('../src/modules/procurement/procurement.service.ts');
        const organizationId = id();
        const facilityId = id();
        const authUserId = id();
        const appUserId = id();
        const staffId = id();
        const supplierId = id();
        const itemId = id();
        let locationId = id();
        const auth = {
          userId: authUserId,
          organizationId,
          organizationName: `Synthetic procurement ${organizationId}`,
          role: 'procurement-test-operator',
          roleName: 'Synthetic Procurement Operator',
        };

        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2)', [organizationId, auth.organizationName]);
        await client.query('INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES($1,$2,$3,$4,true)', [
          facilityId, organizationId, `PR-${facilityId.slice(0, 8)}`, 'Synthetic procurement facility',
        ]);
        await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status)
          VALUES($1,$2,$3,'active')`, [appUserId, authUserId, `pr-${appUserId.slice(0, 8)}`]);
        await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
          VALUES($1,$2,$3,$4,'Synthetic','Procurement Operator','active')`, [
          staffId, organizationId, appUserId, `PR-${staffId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.suppliers(id,organization_id,code,name,status,metadata)
          VALUES($1,$2,$3,$4,'active','{}'::jsonb)`, [
          supplierId, organizationId, `PR-${supplierId.slice(0, 8)}`, 'Synthetic test supplier',
        ]);
        await client.query(`INSERT INTO hms.inventory_items(
          id,organization_id,code,name,item_type,unit_of_measure,track_batch,track_expiry,active
        ) VALUES($1,$2,$3,'Synthetic test stock item','MEDICAL_SUPPLY','test-unit',false,false,true)`, [
          itemId, organizationId, `PR-${itemId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.inventory_locations(facility_id,code,name,inventory_location_type,active)
          VALUES($1,$2,'Synthetic receiving location','STORE',true) RETURNING id`, [
          facilityId, `PR-${locationId.slice(0, 8)}`,
        ]).then(async (result) => {
          // Use the database-generated location identifier in every service call.
          locationId = result.rows[0].id;
        });

        const order = await procurement.createPurchaseOrder(auth, {
          supplierId,
          facilityId,
          currency: 'USD',
          expectedAt: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
          notes: 'Synthetic integration fixture only',
          items: [{ itemId, quantity: '10.000', unitCost: '2.50' }],
        });
        assert.equal(order.status, 'draft');
        assert.equal(order.items.length, 1);
        const purchaseOrderItemId = order.items[0].id;

        const submitted = await procurement.performPurchaseOrderAction(auth, order.id, 'submit', {});
        assert.equal(submitted.status, 'submitted');
        const approved = await procurement.performPurchaseOrderAction(auth, order.id, 'approve', {});
        assert.equal(approved.status, 'approved');

        const receipt = async (quantityReceived) => procurement.createGoodsReceipt(auth, {
          purchaseOrderId: order.id,
          locationId,
          notes: 'Synthetic receipt fixture only',
          items: [{ purchaseOrderItemId, quantityReceived, quantityRejected: '0' }],
        });
        const firstReceipt = await receipt('7.000');
        const excessReceipt = await receipt('4.000');
        assert.equal(firstReceipt.status, 'draft');
        assert.equal(excessReceipt.status, 'draft');

        const postedFirst = await procurement.postGoodsReceipt(auth, firstReceipt.id);
        assert.equal(postedFirst.status, 'posted');
        const firstState = await client.query(`SELECT po.status AS order_status,poi.quantity_received::text,
          sb.quantity_on_hand::text,gr.status AS receipt_status
          FROM hms.purchase_orders po
          JOIN hms.purchase_order_items poi ON poi.organization_id=po.organization_id AND poi.purchase_order_id=po.id
          JOIN hms.stock_balances sb ON sb.item_id=poi.item_id AND sb.inventory_location_id=$3
          JOIN hms.goods_receipts gr ON gr.id=$4
          WHERE po.organization_id=$1 AND po.id=$2`, [organizationId, order.id, locationId, firstReceipt.id]);
        assert.deepEqual(firstState.rows[0], {
          order_status: 'partially_received',
          quantity_received: '7.000',
          quantity_on_hand: '7.000',
          receipt_status: 'posted',
        });

        await assert.rejects(
          procurement.postGoodsReceipt(auth, excessReceipt.id),
          /Accepted quantity exceeds the remaining ordered quantity\./,
          'posting accepted quantity above the remaining order amount is rejected',
        );
        const rejectedPostState = await client.query(`SELECT gr.status AS receipt_status,po.status AS order_status,
          poi.quantity_received::text,sb.quantity_on_hand::text,
          (SELECT count(*)::int FROM hms.stock_transactions st JOIN hms.goods_receipt_items gri
            ON st.reference_type='procurement_receipt_item' AND st.reference_id=gri.id
            WHERE gri.goods_receipt_id=gr.id) AS receipt_stock_movements,
          (SELECT count(*)::int FROM hms.audit_logs al WHERE al.organization_id=gr.organization_id
            AND al.entity_type='goods_receipt' AND al.entity_id=gr.id AND al.action='goods_receipt.posted') AS post_audits
          FROM hms.goods_receipts gr
          JOIN hms.purchase_orders po ON po.organization_id=gr.organization_id AND po.id=gr.purchase_order_id
          JOIN hms.purchase_order_items poi ON poi.organization_id=po.organization_id AND poi.purchase_order_id=po.id
          JOIN hms.stock_balances sb ON sb.item_id=poi.item_id AND sb.inventory_location_id=gr.inventory_location_id
          WHERE gr.organization_id=$1 AND gr.id=$2`, [organizationId, excessReceipt.id]);
        assert.deepEqual(rejectedPostState.rows[0], {
          receipt_status: 'draft',
          order_status: 'partially_received',
          quantity_received: '7.000',
          quantity_on_hand: '7.000',
          receipt_stock_movements: 0,
          post_audits: 0,
        }, 'failed posting leaves receipt, order quantity, stock, and audit unchanged');

        await procurement.cancelGoodsReceipt(auth, excessReceipt.id, { reason: 'Synthetic excess quantity test' });
        const finalReceipt = await receipt('3.000');
        const postedFinal = await procurement.postGoodsReceipt(auth, finalReceipt.id);
        assert.equal(postedFinal.status, 'posted');
        const finalState = await client.query(`SELECT po.status AS order_status,poi.quantity::text AS ordered,
          poi.quantity_received::text AS received,sb.quantity_on_hand::text AS on_hand,
          count(DISTINCT gr.id)::int AS posted_receipts
          FROM hms.purchase_orders po
          JOIN hms.purchase_order_items poi ON poi.organization_id=po.organization_id AND poi.purchase_order_id=po.id
          JOIN hms.stock_balances sb ON sb.item_id=poi.item_id AND sb.inventory_location_id=$3
          JOIN hms.goods_receipts gr ON gr.organization_id=po.organization_id AND gr.purchase_order_id=po.id AND gr.status='posted'
          WHERE po.organization_id=$1 AND po.id=$2
          GROUP BY po.status,poi.quantity,poi.quantity_received,sb.quantity_on_hand`, [organizationId, order.id, locationId]);
        assert.deepEqual(finalState.rows[0], {
          order_status: 'received', ordered: '10.000', received: '10.000', on_hand: '10.000', posted_receipts: 2,
        });

        const persisted = await client.query(`SELECT
          (SELECT count(*)::int FROM hms.purchase_orders WHERE organization_id=$1 AND id=$2 AND po_number=$3 AND status='received') AS orders,
          (SELECT count(*)::int FROM hms.goods_receipts WHERE organization_id=$1 AND id=ANY($4::uuid[]) AND status='posted') AS posted_receipts,
          (SELECT count(*)::int FROM hms.stock_transactions st JOIN hms.goods_receipt_items gri
            ON st.reference_type='procurement_receipt_item' AND st.reference_id=gri.id
            WHERE gri.organization_id=$1 AND gri.goods_receipt_id=ANY($4::uuid[]) AND st.transaction_type='RECEIVE') AS stock_receipts,
          (SELECT count(*)::int FROM hms.audit_logs al WHERE al.organization_id=$1 AND
            ((al.entity_type='purchase_order' AND al.entity_id=$2 AND al.action IN ('purchase_order.created','purchase_order.submitted','purchase_order.approved')) OR
             (al.entity_type='goods_receipt' AND al.entity_id=ANY($4::uuid[]) AND al.action IN ('goods_receipt.created','goods_receipt.posted')) OR
             (al.entity_type='stock_transactions' AND al.action='STOCK_RECEIVED' AND EXISTS (
               SELECT 1 FROM hms.stock_transactions st WHERE st.id=al.entity_id
                 AND st.reference_type='procurement_receipt_item'
             )))) AS workflow_audits
          FROM hms.purchase_orders WHERE organization_id=$1 AND id=$2`, [organizationId, order.id, order.po_number, [firstReceipt.id, finalReceipt.id]]);
        assert.deepEqual(persisted.rows[0], { orders: 1, posted_receipts: 2, stock_receipts: 2, workflow_audits: 9 });

        const history = await procurement.getGoodsReceipt(auth, firstReceipt.id);
        assert.ok(history.history.some((event) => event.action === 'goods_receipt.created'
          && event.new_values.status === 'draft'));
        assert.ok(history.history.some((event) => event.action === 'goods_receipt.posted'
          && event.new_values.status === 'posted'
          && event.new_values.purchaseOrderId === order.id));

        return {
          purchaseOrderId: order.id,
          receiptIds: [firstReceipt.id, excessReceipt.id, finalReceipt.id],
          finalQuantity: finalState.rows[0].on_hand,
          auditCount: persisted.rows[0].workflow_audits,
        };
      } finally {
        if (pool) await pool.end();
        if (previousPool === undefined) delete globalForDatabase.pgPool;
        else globalForDatabase.pgPool = previousPool;
      }
    } });

    assert.equal(replay.cleaned, true, 'the helper removed the exact disposable database created for this run');
    assert.equal(replay.result.finalQuantity, '10.000');
    assert.equal(replay.result.auditCount, 9);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
