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
const requiredPermissions = ['goods_receipts.create', 'goods_receipts.post'];
const signingKeyId = 'goods-receipt-inventory-local-integration-key';
const { privateKey, publicKey } = await generateKeyPair('ES256');
const publicJwk = { ...await exportJWK(publicKey), kid: signingKeyId, alg: 'ES256', use: 'sig' };
const originalSupabaseUrl = process.env.SUPABASE_URL;
const jwksServer = createServer((request, response) => {
  if (request.url !== '/auth/v1/.well-known/jwks.json') {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify({ keys: [publicJwk] }));
});

await new Promise((resolve, reject) => {
  jwksServer.once('error', reject);
  jwksServer.listen(0, '127.0.0.1', resolve);
});
const jwksBase = `http://127.0.0.1:${jwksServer.address().port}`;
process.env.SUPABASE_URL = jwksBase;

after(async () => {
  await new Promise((resolve, reject) => jwksServer.close((error) => error ? reject(error) : resolve()));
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
    .setIssuer(`${jwksBase}/auth/v1`)
    .setAudience('authenticated')
    .setSubject(authUserId)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
}

async function postJson(handler, url, authUserId, body, context) {
  const token = await signedToken(authUserId);
  const request = new Request(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return context === undefined ? handler.POST(request) : handler.POST(request, context);
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, { organizationId, grants = [] }) {
  const authUserId = id();
  const appUserId = id();
  const staffId = id();
  const roleId = id();
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `gr-${appUserId.slice(0, 8)}`],
  );
  await client.query(`
    INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
    VALUES($1,$2,$3,$4,'Synthetic','Goods Receipt Operator','active')
  `, [staffId, organizationId, appUserId, `GR-${staffId.slice(0, 8)}`]);
  await client.query(`
    INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
    VALUES($1,$2,$3,$4,true,false)
  `, [roleId, organizationId, `gr-role-${roleId.slice(0, 8)}`, `Synthetic Goods Receipt Role ${roleId.slice(0, 8)}`]);
  if (grants.length) {
    const inserted = await client.query(`
      INSERT INTO hms.role_permissions(role_id,permission_id)
      SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])
    `, [roleId, grants]);
    assert.equal(inserted.rowCount, grants.length, 'clean-install replay must register each explicitly granted permission');
  }
  await client.query(`
    INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
    VALUES($1,$2,true,NULL,NULL)
  `, [appUserId, roleId]);
  return { authUserId, appUserId, staffId, roleId };
}

test('authenticated Goods Receipt API posts inventory with permission and organization isolation', {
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

      const catalog = await client.query(
        'SELECT code,name,module,description FROM hms.permissions WHERE code=ANY($1::text[]) ORDER BY code',
        [requiredPermissions],
      );
      assert.deepEqual(catalog.rows, [
        {
          code: 'goods_receipts.create',
          name: 'Create Goods Receipts',
          module: 'procurement',
          description: 'Create draft Goods Receipts for approved Purchase Orders.',
        },
        {
          code: 'goods_receipts.post',
          name: 'Post Goods Receipts',
          module: 'procurement',
          description: 'Atomically post received goods into Inventory.',
        },
      ], 'clean-install replay must register both existing Goods Receipt permissions with their authoritative metadata');

      process.env.DATABASE_URL = targetUrl;
      const caFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(caFile)) process.env.DATABASE_CA_FILE = caFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const receiptRoute = await import('../src/app/api/v1/goods-receipts/route.ts');
        const receiptActionRoute = await import('../src/app/api/v1/goods-receipts/[goodsReceiptId]/actions/[action]/route.ts');
        const procurement = await import('../src/modules/procurement/procurement.service.ts');

        const organizationA = id();
        const organizationB = id();
        const facilityId = id();
        const supplierId = id();
        const itemId = id();
        let locationId;

        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2),($3,$4)', [
          organizationA, `Synthetic Goods Receipt A ${organizationA}`,
          organizationB, `Synthetic Goods Receipt B ${organizationB}`,
        ]);
        await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name,active)
          VALUES($1,$2,$3,'Synthetic receiving facility',true)`, [
          facilityId, organizationA, `GR-FAC-${facilityId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.suppliers(id,organization_id,code,name,status,metadata)
          VALUES($1,$2,$3,'Synthetic goods receipt supplier','active','{}'::jsonb)`, [
          supplierId, organizationA, `GR-SUP-${supplierId.slice(0, 8)}`,
        ]);
        await client.query(`INSERT INTO hms.inventory_items(
          id,organization_id,code,name,item_type,unit_of_measure,track_batch,track_expiry,active
        ) VALUES($1,$2,$3,'Synthetic receipt stock item','MEDICAL_SUPPLY','test-unit',false,false,true)`, [
          itemId, organizationA, `GR-ITEM-${itemId.slice(0, 8)}`,
        ]);
        const location = await client.query(`INSERT INTO hms.inventory_locations(
          facility_id,code,name,inventory_location_type,active
        ) VALUES($1,$2,'Synthetic goods receipt location','STORE',true) RETURNING id`, [
          facilityId, `GR-LOC-${id().slice(0, 8)}`,
        ]);
        locationId = location.rows[0].id;

        const apiOperator = await createIdentity(client, { organizationId: organizationA, grants: requiredPermissions });
        const noCreate = await createIdentity(client, { organizationId: organizationA });
        const noPost = await createIdentity(client, { organizationId: organizationA, grants: ['goods_receipts.create'] });
        const organizationBPoster = await createIdentity(client, { organizationId: organizationB, grants: ['goods_receipts.post'] });

        const auth = {
          userId: apiOperator.authUserId,
          organizationId: organizationA,
          organizationName: `Synthetic Goods Receipt A ${organizationA}`,
          role: 'synthetic-goods-receipt-operator',
          roleName: 'Synthetic Goods Receipt Operator',
        };
        const purchaseOrder = await procurement.createPurchaseOrder(auth, {
          supplierId,
          facilityId,
          currency: 'USD',
          expectedAt: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
          notes: 'Synthetic authenticated API fixture only',
          items: [{ itemId, quantity: '10.000', unitCost: '2.50' }],
        });
        assert.equal(purchaseOrder.status, 'draft');
        const submitted = await procurement.performPurchaseOrderAction(auth, purchaseOrder.id, 'submit', {});
        assert.equal(submitted.status, 'submitted');
        const approved = await procurement.performPurchaseOrderAction(auth, purchaseOrder.id, 'approve', {});
        assert.equal(approved.status, 'approved');
        const purchaseOrderItemId = purchaseOrder.items[0].id;
        const orgIds = [organizationA, organizationB];

        const snapshot = async () => {
          const orders = await client.query('SELECT to_jsonb(po) AS row FROM hms.purchase_orders po WHERE po.id=$1 AND po.organization_id=$2 ORDER BY po.id', [purchaseOrder.id, organizationA]);
          const orderItems = await client.query('SELECT to_jsonb(poi) AS row FROM hms.purchase_order_items poi WHERE poi.purchase_order_id=$1 AND poi.organization_id=$2 ORDER BY poi.id', [purchaseOrder.id, organizationA]);
          const receipts = await client.query('SELECT to_jsonb(gr) AS row FROM hms.goods_receipts gr WHERE gr.organization_id=ANY($1::uuid[]) AND gr.purchase_order_id=$2 ORDER BY gr.id', [orgIds, purchaseOrder.id]);
          const receiptItems = await client.query(`SELECT to_jsonb(gri) AS row FROM hms.goods_receipt_items gri
              JOIN hms.goods_receipts gr ON gr.organization_id=gri.organization_id AND gr.id=gri.goods_receipt_id
              WHERE gr.purchase_order_id=$1 AND gr.organization_id=ANY($2::uuid[]) ORDER BY gri.id`, [purchaseOrder.id, orgIds]);
          const batches = await client.query('SELECT to_jsonb(b) AS row FROM hms.inventory_batches b WHERE b.item_id=$1 ORDER BY b.id', [itemId]);
          const balances = await client.query('SELECT to_jsonb(sb) AS row FROM hms.stock_balances sb WHERE sb.item_id=$1 ORDER BY sb.inventory_location_id,sb.batch_id', [itemId]);
          const transactions = await client.query('SELECT to_jsonb(st) AS row FROM hms.stock_transactions st WHERE st.item_id=$1 ORDER BY st.id', [itemId]);
          const counters = await client.query('SELECT to_jsonb(c) AS row FROM hms.procurement_document_counters c WHERE c.organization_id=ANY($1::uuid[]) ORDER BY c.organization_id,c.document_type,c.period', [orgIds]);
          const audits = await client.query('SELECT to_jsonb(a) AS row FROM hms.audit_logs a WHERE a.organization_id=ANY($1::uuid[]) ORDER BY a.id', [orgIds]);
          return Object.fromEntries([
            ['orders', orders], ['orderItems', orderItems], ['receipts', receipts], ['receiptItems', receiptItems],
            ['batches', batches], ['balances', balances], ['transactions', transactions], ['counters', counters], ['audits', audits],
          ].map(([key, result]) => [key, result.rows.map((row) => row.row)]));
        };

        const body = {
          purchaseOrderId: purchaseOrder.id,
          locationId,
          notes: 'Synthetic authenticated API receipt',
          items: [{ purchaseOrderItemId, quantityReceived: '10.000', quantityRejected: '0' }],
        };
        const createPath = 'http://127.0.0.1/api/v1/goods-receipts';
        const beforeMissingCreate = await snapshot();
        const deniedCreate = await readResponse(await postJson(receiptRoute, createPath, noCreate.authUserId, body));
        assert.equal(deniedCreate.status, 403, 'missing goods_receipts.create is denied');
        assert.equal(deniedCreate.body.success, false);
        assert.deepEqual(await snapshot(), beforeMissingCreate,
          'a denied create leaves receipts, purchasing, stock, sequence counters, and audit unchanged');

        const created = await readResponse(await postJson(receiptRoute, createPath, apiOperator.authUserId, body));
        assert.equal(created.status, 201);
        assert.equal(created.body.success, true);
        const receiptId = created.body.data.id;
        assert.ok(receiptId);
        assert.equal(created.body.data.status, 'draft');
        assert.equal(created.body.data.organization_id, organizationA);
        assert.equal(created.body.data.purchase_order_id, purchaseOrder.id);
        assert.equal(created.body.data.items.length, 1);

        const actionContext = (goodsReceiptId) => ({
          params: Promise.resolve({ goodsReceiptId, action: 'post' }),
        });
        const postPath = (goodsReceiptId) => `http://127.0.0.1/api/v1/goods-receipts/${goodsReceiptId}/actions/post`;
        const beforeMissingPost = await snapshot();
        const deniedPost = await readResponse(await postJson(
          receiptActionRoute, postPath(receiptId), noPost.authUserId, {}, actionContext(receiptId),
        ));
        assert.equal(deniedPost.status, 403, 'missing goods_receipts.post is denied');
        assert.equal(deniedPost.body.success, false);
        assert.deepEqual(await snapshot(), beforeMissingPost,
          'a denied post leaves receipt, purchase order, stock, and audit unchanged');

        const beforeCrossOrganizationPost = await snapshot();
        const crossOrganizationPost = await readResponse(await postJson(
          receiptActionRoute, postPath(receiptId), organizationBPoster.authUserId, {}, actionContext(receiptId),
        ));
        assert.equal(crossOrganizationPost.status, 404,
          'organization-scoped receipt lookup hides Organization A receipts from Organization B');
        assert.equal(crossOrganizationPost.body.success, false);
        assert.deepEqual(await snapshot(), beforeCrossOrganizationPost,
          'a cross-organization post leaves Organization A receipt, purchasing, stock, sequence, and audit unchanged');

        const posted = await readResponse(await postJson(
          receiptActionRoute, postPath(receiptId), apiOperator.authUserId, {}, actionContext(receiptId),
        ));
        assert.equal(posted.status, 200);
        assert.equal(posted.body.success, true);
        assert.equal(posted.body.data.status, 'posted');
        assert.equal(posted.body.data.organization_id, organizationA);
        assert.equal(posted.body.data.purchase_order_id, purchaseOrder.id);

        const persisted = await client.query(`
          SELECT gr.status AS receipt_status,gr.receipt_number,gr.organization_id,gr.purchase_order_id,
                 gr.created_by_user_id,gr.received_by_user_id,gr.posted_by_user_id,
                 poi.quantity::text AS ordered_quantity,poi.quantity_received::text AS received_quantity,
                 po.status AS purchase_order_status,sb.quantity_on_hand::text AS stock_on_hand,
                 (SELECT count(*)::int FROM hms.stock_transactions st
                   JOIN hms.goods_receipt_items gri ON st.reference_type='procurement_receipt_item' AND st.reference_id=gri.id
                   WHERE gri.organization_id=$1 AND gri.goods_receipt_id=$2 AND st.transaction_type='RECEIVE') AS receive_transactions
          FROM hms.goods_receipts gr
          JOIN hms.purchase_orders po ON po.organization_id=gr.organization_id AND po.id=gr.purchase_order_id
          JOIN hms.purchase_order_items poi ON poi.organization_id=po.organization_id AND poi.purchase_order_id=po.id
          JOIN hms.stock_balances sb ON sb.item_id=poi.item_id AND sb.inventory_location_id=gr.inventory_location_id
          WHERE gr.organization_id=$1 AND gr.id=$2
        `, [organizationA, receiptId]);
        assert.match(persisted.rows[0].receipt_number, /^GR-\d{6}-\d{6}$/,
          'receipt number follows the source-defined GR-YYYYMM-sequence format');
        assert.deepEqual(persisted.rows[0], {
          receipt_status: 'posted',
          receipt_number: persisted.rows[0].receipt_number,
          organization_id: organizationA,
          purchase_order_id: purchaseOrder.id,
          created_by_user_id: apiOperator.appUserId,
          received_by_user_id: apiOperator.appUserId,
          posted_by_user_id: apiOperator.appUserId,
          ordered_quantity: '10.000',
          received_quantity: '10.000',
          purchase_order_status: 'received',
          stock_on_hand: '10.000',
          receive_transactions: 1,
        });

        const audit = await client.query(`
          SELECT action,user_id,entity_type,entity_id,new_values
          FROM hms.audit_logs
          WHERE organization_id=$1 AND (
            (entity_type='goods_receipt' AND entity_id=$2 AND action IN ('goods_receipt.created','goods_receipt.posted'))
            OR (entity_type='stock_transactions' AND action='STOCK_RECEIVED' AND entity_id IN (
              SELECT st.id FROM hms.stock_transactions st
              JOIN hms.goods_receipt_items gri ON st.reference_type='procurement_receipt_item' AND st.reference_id=gri.id
              WHERE gri.organization_id=$1 AND gri.goods_receipt_id=$2
            ))
          ) ORDER BY action,entity_type,entity_id
        `, [organizationA, receiptId]);
        assert.equal(audit.rowCount, 3, 'receipt creation, receipt posting, and stock receipt each write an audit event');
        assert.ok(audit.rows.every((event) => event.user_id === apiOperator.appUserId),
          'all API-driven receipt and inventory audit events are attributed to the authenticated application user');
        assert.deepEqual(audit.rows.map((event) => event.action).sort(), [
          'STOCK_RECEIVED', 'goods_receipt.created', 'goods_receipt.posted',
        ]);
        assert.ok(audit.rows.find((event) => event.action === 'goods_receipt.posted').new_values.purchaseOrderId === purchaseOrder.id);

        const finalSnapshot = await snapshot();
        assert.equal(finalSnapshot.receipts.length, 1);
        assert.equal(finalSnapshot.transactions.length, 1);
        assert.equal(finalSnapshot.balances.length, 1);

        return {
          receiptId,
          receiptNumber: persisted.rows[0].receipt_number,
          deniedCreateStatus: deniedCreate.status,
          deniedPostStatus: deniedPost.status,
          crossOrganizationStatus: crossOrganizationPost.status,
          onHand: persisted.rows[0].stock_on_hand,
          audits: audit.rowCount,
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

    assert.equal(replay.cleaned, true, 'the helper removed the exact run-owned disposable database');
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.ok(replay.result.receiptId);
    assert.equal(replay.result.deniedCreateStatus, 403);
    assert.equal(replay.result.deniedPostStatus, 403);
    assert.equal(replay.result.crossOrganizationStatus, 404);
    assert.equal(replay.result.onHand, '10.000');
    assert.equal(replay.result.audits, 3);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
