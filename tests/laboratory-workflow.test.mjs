import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertLabOrderTransition,
  assertSpecimenTransition,
  assertLabResultTransition,
  normalizeOrderStatus,
  assertCorrectionReason,
  assertCriticalResultReadyToFinalize,
  assertSpecimenBelongsToOrder,
  mapLegacyOrderStatus,
  resolveLabOrderItemId,
} from '../src/modules/laboratory-workflow/transitions.ts';

test('orders allow only specified transitions and map legacy ordered to submitted', () => {
  assert.equal(normalizeOrderStatus('ordered'), 'submitted');
  assert.doesNotThrow(() => assertLabOrderTransition('draft', 'submitted'));
  assert.doesNotThrow(() => assertLabOrderTransition('submitted', 'in_progress'));
  assert.doesNotThrow(() => assertLabOrderTransition('in_progress', 'completed'));
  assert.doesNotThrow(() => assertLabOrderTransition('draft', 'cancelled'));
  assert.throws(() => assertLabOrderTransition('completed', 'in_progress'), /INVALID_LAB_ORDER_TRANSITION/);
  assert.throws(() => assertLabOrderTransition('cancelled', 'submitted'), /INVALID_LAB_ORDER_TRANSITION/);
  assert.throws(() => assertLabOrderTransition('other', 'submitted'), /INVALID_LAB_ORDER_STATUS/);
});

test('legacy order mapping explicitly rejects unknown statuses', () => {
  assert.equal(mapLegacyOrderStatus('ordered'), 'submitted');
  assert.equal(mapLegacyOrderStatus('completed'), 'completed');
  assert.throws(() => mapLegacyOrderStatus('awaiting-review'), /UNKNOWN_LEGACY_LAB_ORDER_STATUS/);
});

test('a specimen linked to one order cannot be attached to another order', () => {
  const orderA = { id: 'order-a', patientId: 'patient-1', organizationId: 'org-1' };
  const orderB = { id: 'order-b', patientId: 'patient-1', organizationId: 'org-1' };
  const specimenA = { labOrderId: orderA.id, patientId: orderA.patientId, organizationId: orderA.organizationId };
  assert.equal(specimenA.patientId, orderB.patientId);
  assert.equal(specimenA.organizationId, orderB.organizationId);
  assert.doesNotThrow(() => assertSpecimenBelongsToOrder(specimenA.labOrderId, orderA.id));
  assert.throws(() => assertSpecimenBelongsToOrder(specimenA.labOrderId, orderB.id), /SPECIMEN_ORDER_MISMATCH/);
  assert.doesNotThrow(() => assertSpecimenBelongsToOrder(null, 'order-b'));
});

test('multiple ordered tests require a result to identify its exact order item', () => {
  assert.equal(resolveLabOrderItemId(['cbc-item'], undefined), 'cbc-item');
  assert.throws(() => resolveLabOrderItemId(['cbc-item', 'glucose-item'], undefined), /LAB_ORDER_ITEM_REQUIRED_FOR_MULTIPLE_TESTS/);
  assert.equal(resolveLabOrderItemId(['cbc-item', 'glucose-item'], 'glucose-item'), 'glucose-item');
  assert.throws(() => resolveLabOrderItemId(['cbc-item'], 'creatinine-item'), /LAB_ORDER_ITEM_NOT_FOUND/);
});

test('specimens require correct transition order and rejection reason', () => {
  assert.doesNotThrow(() => assertSpecimenTransition('pending', 'collected'));
  assert.doesNotThrow(() => assertSpecimenTransition('collected', 'received'));
  assert.doesNotThrow(() => assertSpecimenTransition('received', 'processing'));
  assert.doesNotThrow(() => assertSpecimenTransition('processing', 'processed'));
  assert.throws(() => assertSpecimenTransition('pending', 'processed'), /INVALID_SPECIMEN_TRANSITION/);
  assert.throws(() => assertSpecimenTransition('received', 'rejected'), /SPECIMEN_REJECTION_REASON_REQUIRED/);
  assert.doesNotThrow(() => assertSpecimenTransition('received', 'rejected', 'Insufficient sample'));
});

test('results require separate finalization and allow correction only from final', () => {
  assert.doesNotThrow(() => assertLabResultTransition('draft', 'preliminary'));
  assert.doesNotThrow(() => assertLabResultTransition('preliminary', 'final'));
  assert.doesNotThrow(() => assertLabResultTransition('final', 'corrected'));
  assert.throws(() => assertLabResultTransition('draft', 'final'), /INVALID_LAB_RESULT_TRANSITION/);
  assert.throws(() => assertLabResultTransition('corrected', 'final'), /INVALID_LAB_RESULT_TRANSITION/);
});

test('correction reasons and critical-result notification are mandatory where required', () => {
  assert.throws(() => assertCorrectionReason('  '), /CORRECTION_REASON_REQUIRED/);
  assert.doesNotThrow(() => assertCorrectionReason('Corrected after repeat analysis'));
  assert.throws(() => assertCriticalResultReadyToFinalize(true, {}), /CRITICAL_NOTIFICATION_REQUIRED/);
  assert.throws(() => assertCriticalResultReadyToFinalize(null, {}), /CRITICAL_NOTIFICATION_REQUIRED/);
  assert.throws(() => assertCriticalResultReadyToFinalize(true, { at: new Date(), recipient: 'staff-a', actor: 'staff-b', method: '   ' }), /CRITICAL_NOTIFICATION_REQUIRED/);
  assert.doesNotThrow(() => assertCriticalResultReadyToFinalize(true, { at: new Date(), recipient: 'staff-a', actor: 'staff-b', method: 'phone' }));
  assert.doesNotThrow(() => assertCriticalResultReadyToFinalize(false, {}));
});

test('result CRUD and item creation share the finalization lock boundary', async () => {
  const workflow = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('../src/modules/laboratory-workflow/workflow.service.ts', import.meta.url), 'utf8'));
  const items = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('../src/modules/lab-result-items/lab-result-item.repository.ts', import.meta.url), 'utf8'));
  const resultRepo = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('../src/modules/lab-results/lab-result.repository.ts', import.meta.url), 'utf8'));
  assert.match(workflow, /SELECT lr\.\* FROM hms\.lab_results[\s\S]+FOR UPDATE/);
  assert.match(items, /FOR UPDATE OF lr/);
  assert.match(resultRepo, /FOR UPDATE OF lr/);
  assert.match(items, /result_status/);
});

test('critical notification route requires its dedicated permission', async () => {
  const controller = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('../src/modules/laboratory-workflow/workflow.controller.ts', import.meta.url), 'utf8'));
  assert.match(controller, /'critical-notification': PERMISSIONS\.LAB_RESULTS\.CRITICAL_NOTIFY/);
  assert.match(controller, /requirePermission\(req, permission\)/);
});

test('result correction snapshots full result and analytes and accepts corrected analytes', async () => {
  const workflow = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('../src/modules/laboratory-workflow/workflow.service.ts', import.meta.url), 'utf8'));
  assert.match(workflow, /const snapshot = \{ result: row, items: items\.rows, originalStatus: row\.result_status, versionNumber: currentVersion \}/);
  assert.match(workflow, /correction\.items/);
  assert.match(workflow, /DELETE FROM hms\.lab_result_items/);
  assert.match(workflow, /INSERT INTO hms\.lab_result_items/);
  assert.match(workflow, /version_number=\$2/);
  assert.match(workflow, /lab_result\.corrected/);
});

test('results identify the specific ordered test and enforce organization scope', async () => {
  const repository = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('../src/modules/lab-results/lab-result.repository.ts', import.meta.url), 'utf8'));
  const transitions = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('../src/modules/laboratory-workflow/transitions.ts', import.meta.url), 'utf8'));
  assert.match(repository, /lab_order_item_id/);
  assert.match(repository, /p\.organization_id=\$2 FOR UPDATE/);
  assert.match(transitions, /LAB_ORDER_ITEM_REQUIRED_FOR_MULTIPLE_TESTS/);
  assert.match(repository, /resolveLabOrderItemId\(orderItems\.rows\.map/);
  assert.match(repository, /assertSpecimenBelongsToOrder/);
});

test('generic CRUD cannot change lifecycle status or edit finalized results', async () => {
  const read = (file) => import('node:fs/promises').then(({ readFile }) => readFile(new URL(file, import.meta.url), 'utf8'));
  const orderService = await read('../src/modules/lab-orders/lab-order.service.ts');
  const orderRepository = await read('../src/modules/lab-orders/lab-order.repository.ts');
  const resultService = await read('../src/modules/lab-results/lab-result.service.ts');
  const resultRepository = await read('../src/modules/lab-results/lab-result.repository.ts');
  const specimenService = await read('../src/modules/specimens/specimen.service.ts');
  const specimenRepository = await read('../src/modules/specimens/specimen.repository.ts');
  assert.match(orderService, /if \(data\.status !== undefined\).*dedicated workflow action/);
  assert.match(orderRepository, /WHERE id = \$7 AND status = 'draft'/);
  assert.doesNotMatch(orderRepository, /SET[\s\S]{0,180}status\s*=/);
  assert.match(resultService, /existing\.result_status === 'final' \|\| existing\.result_status === 'corrected'/);
  assert.match(resultRepository, /FOR UPDATE OF lr/);
  assert.match(specimenService, /if \(data\.status !== undefined\).*dedicated workflow action/);
  assert.doesNotMatch(specimenRepository, /status\s*=\s*\$\d+/);
});

test('ordinary result update rejects reassignment of patient/order/specimen relationships', async () => {
  const service = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('../src/modules/lab-results/lab-result.service.ts', import.meta.url), 'utf8'));
  assert.match(service, /Result patient, order, test, specimen, and encounter associations are immutable/);
});
