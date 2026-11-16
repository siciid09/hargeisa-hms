import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assessLabOrderCompletion } from '../src/modules/laboratory-workflow/completion-readiness.ts';
import { cancelLabOrderItemInTransaction, transitionOrderInTransaction } from '../src/modules/laboratory-workflow/workflow.service.ts';

const order = (overrides = {}) => ({ id: 'order-1', patient_id: 'patient-1', status: 'in_progress', specimen_required: false, ...overrides });
const item = (id = 'item-1', overrides = {}) => ({ id, test_name_snapshot: id.toUpperCase(), specimen_type_snapshot: 'Blood', status: 'in_progress', ...overrides });
const result = (itemId = 'item-1', overrides = {}) => ({
  id: `result-${itemId}`, lab_order_item_id: itemId, specimen_id: null, result_status: 'final',
  verified_by_staff_id: 'staff-verifier', verified_at: '2026-10-07T10:00:00Z', ...overrides,
});
const specimen = (overrides = {}) => ({
  id: 'specimen-1', patient_id: 'patient-1', lab_order_id: 'order-1', specimen_type: 'Blood', status: 'processed', ...overrides,
});
const cancellation = (itemId = 'item-1', overrides = {}) => ({ entity_id: itemId, user_id: 'app-user-1', reason: 'Insufficient sample', ...overrides });
const assess = (overrides = {}) => assessLabOrderCompletion({
  order: order(), items: [item()], results: [result()], specimens: [], itemCancellationAudits: [], ...overrides,
});

function completionTransactionClient({ results = [result()] } = {}) {
  const statements = [];
  const client = {
    async query(sql, values = []) {
      statements.push(sql);
      if (sql.includes('FROM hms.lab_orders lo') && sql.includes('FOR UPDATE OF lo')) return { rows: [order()] };
      if (sql.includes('FROM hms.lab_order_items oi')) return { rows: [item()] };
      if (sql.includes('FROM hms.lab_results lr')) return { rows: results };
      if (sql.includes('FROM hms.specimens s')) return { rows: [] };
      if (sql.includes('FROM hms.audit_logs')) return { rows: [] };
      if (sql.includes('SELECT u.id') && sql.includes('hms.app_users')) return { rows: [{ id: 'app-user-1' }] };
      if (/^\s*UPDATE hms\.lab_orders\b/i.test(sql)) return { rows: [order({ status: values[1] })] };
      if (/^\s*UPDATE hms\.lab_order_items\b/i.test(sql)) return { rows: [] };
      if (/^\s*INSERT INTO hms\.audit_logs\b/i.test(sql)) return { rows: [], rowCount: 1 };
      throw new Error(`Unexpected SQL in fake completion transaction: ${sql}`);
    },
  };
  return { client, statements };
}

test('single test with specimen not required completes from one final verified result', () => {
  const readiness = assess();
  assert.equal(readiness.canComplete, true);
  assert.deepEqual(readiness.blockers, []);
  assert.equal(assess({ results: [result('item-1', { specimen_id: 'specimen-1' })], specimens: [specimen({ status: 'rejected' })] }).canComplete, false,
    'a linked but rejected specimen never qualifies, even when a specimen was optional');
});

test('specimen-required test needs its own matching processed specimen linked through the result', () => {
  const readiness = assess({
    order: order({ specimen_required: true }),
    results: [result('item-1', { specimen_id: 'specimen-1' })],
    specimens: [specimen()],
  });
  assert.equal(readiness.canComplete, true);
});

test('missing result and draft or preliminary results block completion', () => {
  assert.match(assess({ results: [] }).blockers.join(' '), /needs a final, verified result/);
  for (const status of ['draft', 'preliminary']) {
    assert.match(assess({ results: [result('item-1', { result_status: status })] }).blockers.join(' '), /finalize and verify/);
  }
});

test('final result without verification actor or timestamp blocks completion', () => {
  const readiness = assess({ results: [result('item-1', { verified_by_staff_id: null, verified_at: null })] });
  assert.match(readiness.blockers.join(' '), /not verified by Laboratory staff/);
});

test('processed specimen qualifies, while missing, rejected, and unprocessed specimens do not', () => {
  const requiredOrder = order({ specimen_required: true });
  const linkedResult = result('item-1', { specimen_id: 'specimen-1' });
  assert.match(assess({ order: requiredOrder, results: [result('item-1', { specimen_id: null })] }).blockers.join(' '), /requires a linked specimen/);
  for (const status of ['pending', 'collected', 'received', 'processing', 'rejected']) {
    const readiness = assess({ order: requiredOrder, results: [linkedResult], specimens: [specimen({ status })] });
    assert.match(readiness.blockers.join(' '), /specimen is .*processed state is required/);
  }
  assert.equal(assess({ order: requiredOrder, results: [linkedResult], specimens: [specimen()] }).canComplete, true);
});

test('specimen patient, order, and type must match the ordered test', () => {
  const requiredOrder = order({ specimen_required: true });
  const linkedResult = result('item-1', { specimen_id: 'specimen-1' });
  assert.match(assess({ order: requiredOrder, results: [linkedResult], specimens: [specimen({ patient_id: 'other-patient' })] }).blockers.join(' '), /specimen for this patient and order/);
  assert.match(assess({ order: requiredOrder, results: [linkedResult], specimens: [specimen({ specimen_type: 'Urine' })] }).blockers.join(' '), /specimen type does not match/);
});

test('multi-test order requires a qualifying result for every non-cancelled item', () => {
  const items = [item('item-1'), item('item-2')];
  assert.equal(assess({ items, results: [result('item-1'), result('item-2')] }).canComplete, true);
  const missing = assess({ items, results: [result('item-1')] });
  assert.equal(missing.canComplete, false);
  assert.ok(missing.blockers.some((blocker) => blocker.includes('ITEM-2') && blocker.includes('needs a final')));
});

test('cancelled item qualifies only with a recorded actor and reason; an all-cancelled order cannot complete', () => {
  const cancelled = item('item-1', { status: 'cancelled' });
  assert.equal(assess({ items: [cancelled], results: [], itemCancellationAudits: [cancellation()] }).allItemsCancelled, true);
  assert.match(assess({ items: [cancelled], results: [], itemCancellationAudits: [cancellation()] }).blockers.join(' '), /must remain cancelled/);
  assert.match(assess({ items: [cancelled], results: [], itemCancellationAudits: [] }).blockers.join(' '), /without an authenticated actor and recorded reason/);
  assert.equal(assess({ items: [cancelled, item('item-2')], results: [result('item-2')], itemCancellationAudits: [cancellation()] }).canComplete, true);
});

test('duplicate active results and cancelled parent orders fail closed', () => {
  assert.match(assess({ results: [result(), result('item-1', { id: 'result-duplicate' })] }).blockers.join(' '), /multiple active results/);
  assert.match(assess({ order: order({ status: 'cancelled' }) }).blockers.join(' '), /Only an in-progress/);
});

test('completion failure performs no UPDATE, INSERT, or DELETE in the transaction', async () => {
  const calls = [];
  const fakeClient = {
    async query(sql) {
      calls.push(sql);
      if (sql.includes('FROM hms.lab_orders lo') && sql.includes('FOR UPDATE')) return { rows: [order()] };
      if (sql.includes('FROM hms.lab_order_items oi')) return { rows: [item()] };
      if (sql.includes('FROM hms.lab_results lr')) return { rows: [] };
      if (sql.includes('FROM hms.specimens s')) return { rows: [] };
      if (sql.includes('FROM hms.audit_logs')) return { rows: [] };
      throw new Error(`Unexpected SQL in fake completion transaction: ${sql}`);
    },
  };
  await assert.rejects(transitionOrderInTransaction(fakeClient, { id: 'order-1', organizationId: 'org-1', authUserId: 'actor-1' }, 'completed'), /needs a final, verified result/);
  assert.equal(calls.some((sql) => /^\s*(UPDATE|INSERT|DELETE)\b/i.test(sql)), false);
});

test('authenticated per-item cancellation records reason and cancels parent when last item is cancelled', async () => {
  const calls = [];
  const fakeClient = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes('FROM hms.lab_orders lo') && sql.includes('FOR UPDATE')) return { rows: [order()] };
      if (sql.includes('FROM hms.lab_order_items WHERE id=')) return { rows: [item()] };
      if (sql.includes('FROM hms.lab_results') && sql.includes('result_status IN')) return { rows: [] };
      if (sql.includes('SELECT s.id') && sql.includes('hms.staff s')) return { rows: [{ id: 'staff-1' }] };
      if (sql.includes('UPDATE hms.lab_order_items')) return { rows: [{ ...item(), status: 'cancelled' }] };
      if (sql.includes('SELECT u.id') && sql.includes('hms.app_users')) return { rows: [{ id: 'app-user-1' }] };
      if (sql.includes('INSERT INTO hms.audit_logs')) return { rows: [], rowCount: 1 };
      if (sql.includes('count(*)::text AS remaining')) return { rows: [{ remaining: '0' }] };
      if (sql.includes("UPDATE hms.lab_orders SET status='cancelled'")) return { rows: [{ ...order(), status: 'cancelled' }] };
      throw new Error(`Unexpected SQL in fake cancellation transaction: ${sql}`);
    },
  };
  const result = await cancelLabOrderItemInTransaction(fakeClient, { id: 'order-1', organizationId: 'org-1', authUserId: 'actor-1' }, 'item-1', 'Insufficient sample');
  assert.equal(result.item.status, 'cancelled');
  assert.equal(result.order.status, 'cancelled');
  const auditWrites = calls.filter(({ sql }) => sql.includes('INSERT INTO hms.audit_logs'));
  assert.equal(auditWrites.length, 2, 'item cancellation and parent cancellation are both audited atomically');
  assert.ok(auditWrites.every(({ values }) => values[9] === 'Insufficient sample'));
});

test('per-item cancellation leaves parent in progress when another test remains', async () => {
  const fakeClient = {
    async query(sql) {
      if (sql.includes('FROM hms.lab_orders lo') && sql.includes('FOR UPDATE')) return { rows: [order()] };
      if (sql.includes('FROM hms.lab_order_items WHERE id=')) return { rows: [item()] };
      if (sql.includes('FROM hms.lab_results') && sql.includes('result_status IN')) return { rows: [] };
      if (sql.includes('SELECT s.id') && sql.includes('hms.staff s')) return { rows: [{ id: 'staff-1' }] };
      if (sql.includes('UPDATE hms.lab_order_items')) return { rows: [{ ...item(), status: 'cancelled' }] };
      if (sql.includes('SELECT u.id') && sql.includes('hms.app_users')) return { rows: [{ id: 'app-user-1' }] };
      if (sql.includes('INSERT INTO hms.audit_logs')) return { rows: [], rowCount: 1 };
      if (sql.includes('count(*)::text AS remaining')) return { rows: [{ remaining: '1' }] };
      throw new Error(`Unexpected SQL in fake cancellation transaction: ${sql}`);
    },
  };
  const result = await cancelLabOrderItemInTransaction(fakeClient, { id: 'order-1', organizationId: 'org-1', authUserId: 'actor-1' }, 'item-1', 'Duplicate test');
  assert.equal(result.item.status, 'cancelled');
  assert.equal(result.order.status, 'in_progress');
});

test('per-item cancellation rejects cancelled, finalized, blank-reason, and unauthenticated operations before writes', async () => {
  const scenario = (itemStatus, hasFinalResult, actorExists = true) => {
    const writes = [];
    const fakeClient = {
      async query(sql) {
        if (/^\s*(UPDATE|INSERT|DELETE)\b/i.test(sql)) writes.push(sql);
        if (sql.includes('FROM hms.lab_orders lo') && sql.includes('FOR UPDATE')) return { rows: [order()] };
        if (sql.includes('FROM hms.lab_order_items WHERE id=')) return { rows: [item('item-1', { status: itemStatus })] };
        if (sql.includes('FROM hms.lab_results') && sql.includes('result_status IN')) return { rows: hasFinalResult ? [{ '?column?': 1 }] : [] };
        if (sql.includes('SELECT s.id') && sql.includes('hms.staff s')) return { rows: actorExists ? [{ id: 'staff-1' }] : [] };
        throw new Error(`Unexpected SQL in fake cancellation transaction: ${sql}`);
      },
    };
    return { fakeClient, writes };
  };

  for (const [itemStatus, finalResult, reason, actor, message] of [
    ['cancelled', false, 'Reason', true, /already cancelled/],
    ['in_progress', true, 'Reason', true, /final or corrected result/],
    ['in_progress', false, 'Reason', false, /Authenticated staff member/],
    ['in_progress', false, '  ', true, /cancellation reason/],
  ]) {
    const { fakeClient, writes } = scenario(itemStatus, finalResult, actor);
    await assert.rejects(cancelLabOrderItemInTransaction(fakeClient, { id: 'order-1', organizationId: 'org-1', authUserId: 'actor-1' }, 'item-1', reason), message);
    assert.deepEqual(writes, [], `no writes for rejected cancellation (${String(message)})`);
  }
});

test('Hargeisa Administrator with lab_orders.complete can complete a ready order through the shared transaction guard', async () => {
  const controller = await readFile(new URL('../src/modules/laboratory-workflow/workflow.controller.ts', import.meta.url), 'utf8');
  const permissionCodes = await readFile(new URL('../src/lib/permission-codes.ts', import.meta.url), 'utf8');
  const migration = await readFile(new URL('../database/migrations/20261012_laboratory_order_completion_rbac.sql', import.meta.url), 'utf8');
  const service = await readFile(new URL('../src/modules/laboratory-workflow/workflow.service.ts', import.meta.url), 'utf8');
  const cancellationRoute = await readFile(new URL('../src/app/api/v1/lab-orders/[labOrderId]/items/[labOrderItemId]/cancel/route.ts', import.meta.url), 'utf8');
  const orderHandler = controller.slice(controller.indexOf("if (entity === 'orders')"), controller.indexOf("if (entity === 'specimens')"));
  const roleGrantInsert = migration.match(/INSERT INTO hms\.role_permissions[\s\S]*?ON CONFLICT \(role_id, permission_id\) DO NOTHING;/i)?.[0] ?? '';

  assert.match(orderHandler, /complete: PERMISSIONS\.LAB_ORDERS\.COMPLETE/);
  assert.match(orderHandler, /requirePermission\(req, permission\)/);
  assert.match(orderHandler, /transitionOrder\(/);
  assert.doesNotMatch(orderHandler, /Administrator|admin/i, 'completion has no role-specific application bypass');
  assert.match(controller, /requirePermission\(req, PERMISSIONS\.LAB_ORDERS\.CANCEL\)/);
  assert.match(cancellationRoute, /laboratoryOrderItemCancellationHandler/);
  assert.match(permissionCodes, /COMPLETE: 'lab_orders\.complete'/);
  assert.match(roleGrantInsert, /o\.name = 'Hargeisa Group Hospital'/);
  assert.match(roleGrantInsert, /r\.code = 'admin' AND r\.name = 'Administrator'/);
  assert.match(roleGrantInsert, /r\.code = 'laboratory-verifier' AND r\.name = 'Laboratory Verifier'/);
  assert.match(roleGrantInsert, /r\.active = true[\s\S]*r\.is_system_role = false/);
  assert.match(migration, /rp\.role_id NOT IN \(administrator_role_id, verifier_role_id\)/);
  assert.match(migration, /user-role assignments changed/);
  assert.doesNotMatch(migration, /INSERT\s+INTO\s+hms\.user_roles/i);
  assert.match(service, /if \(next === 'completed'\)[\s\S]*loadCompletionSnapshot\(client, scope, true\)[\s\S]*assessLabOrderCompletion\(snapshot\)/);

  const { client, statements } = completionTransactionClient();
  const completed = await transitionOrderInTransaction(client, { id: 'order-1', organizationId: 'org-1', authUserId: 'administrator-user' }, 'completed');
  assert.equal(completed.status, 'completed');
  assert.equal(statements.filter((sql) => /^\s*UPDATE\s+hms\.lab_orders\b/i.test(sql)).length, 1);
});

test('Hargeisa Administrator permission does not bypass the completion contract', async () => {
  const migration = await readFile(new URL('../database/migrations/20261012_laboratory_order_completion_rbac.sql', import.meta.url), 'utf8');
  assert.match(migration, /r\.code = 'admin' AND r\.name = 'Administrator'/);

  const { client, statements } = completionTransactionClient({ results: [] });
  await assert.rejects(
    transitionOrderInTransaction(client, { id: 'order-1', organizationId: 'org-1', authUserId: 'administrator-user' }, 'completed'),
    /needs a final, verified result/,
  );
  assert.equal(statements.some((sql) => /^\s*(UPDATE|INSERT|DELETE)\b/i.test(sql)), false,
    'a failed Administrator completion attempt performs no writes');
});

test('Laboratory Verifier retains completion permission and no unrelated role receives it', async () => {
  const migration = await readFile(new URL('../database/migrations/20261012_laboratory_order_completion_rbac.sql', import.meta.url), 'utf8');
  const roleGrantInsert = migration.match(/INSERT INTO hms\.role_permissions[\s\S]*?ON CONFLICT \(role_id, permission_id\) DO NOTHING;/i)?.[0] ?? '';

  assert.match(roleGrantInsert, /r\.code = 'laboratory-verifier' AND r\.name = 'Laboratory Verifier'/);
  assert.match(migration, /role_id NOT IN \(administrator_role_id, verifier_role_id\)/,
    'both preflight and postflight reject grants to unrelated roles');
  assert.match(migration, /SELECT verifier_role_id, completion_permission_id\s+UNION\s+SELECT administrator_role_id, completion_permission_id/,
    'postflight permits only the Verifier and Administrator grants beyond the snapshot');
  assert.match(migration, /NOT EXISTS \([\s\S]*rp\.role_id = verifier_role_id AND rp\.permission_id = completion_permission_id/,
    'postflight confirms that the Verifier retains lab_orders.complete');
});
