import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import {
  availableQuantity,
  canTransitionRequisition,
  preferredFefoBatch,
} from '../src/modules/inventory/inventory.rules.ts';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './inventory.rules' && context.parentURL?.endsWith('/inventory.validation.ts')) {
      return nextResolve('./inventory.rules.ts', context);
    }
    return nextResolve(specifier, context);
  },
});

const {
  adjustmentSchema,
  createItemSchema,
  requisitionSearchSchema,
  transactionSearchSchema,
  updateItemSchema,
  updateLocationSchema,
} = await import('../src/modules/inventory/inventory.validation.ts');

test('requisition lifecycle allows only the approved transitions', () => {
  assert.equal(canTransitionRequisition('DRAFT', 'SUBMITTED'), true);
  assert.equal(canTransitionRequisition('DRAFT', 'CANCELLED'), true);
  assert.equal(canTransitionRequisition('DRAFT', 'APPROVED'), false);
  assert.equal(canTransitionRequisition('SUBMITTED', 'APPROVED'), true);
  assert.equal(canTransitionRequisition('SUBMITTED', 'REJECTED'), true);
  assert.equal(canTransitionRequisition('SUBMITTED', 'CANCELLED'), true);
  assert.equal(canTransitionRequisition('APPROVED', 'PARTIALLY_FULFILLED'), true);
  assert.equal(canTransitionRequisition('APPROVED', 'FULFILLED'), true);
  assert.equal(canTransitionRequisition('APPROVED', 'CANCELLED', 0), true);
  assert.equal(canTransitionRequisition('APPROVED', 'CANCELLED', 1), false);
  assert.equal(canTransitionRequisition('PARTIALLY_FULFILLED', 'PARTIALLY_FULFILLED'), true);
  assert.equal(canTransitionRequisition('PARTIALLY_FULFILLED', 'FULFILLED'), true);
  assert.equal(canTransitionRequisition('PARTIALLY_FULFILLED', 'CANCELLED'), false);
  assert.equal(canTransitionRequisition('FULFILLED', 'CANCELLED'), false);
  assert.equal(canTransitionRequisition('REJECTED', 'APPROVED'), false);
  assert.equal(canTransitionRequisition('CANCELLED', 'SUBMITTED'), false);
});

test('available quantity subtracts reservations from on-hand stock', () => {
  assert.equal(availableQuantity(12, 5), 7);
  assert.equal(availableQuantity(0, 0), 0);
});

test('FEFO selects the earliest unexpired batch with available stock', () => {
  const selected = preferredFefoBatch([
    { id: 'expired', expiryDate: '2026-09-24', available: 10 },
    { id: 'empty', expiryDate: '2026-09-26', available: 0 },
    { id: 'later', expiryDate: '2026-10-01', available: 4 },
    { id: 'earliest-z', expiryDate: '2026-09-26', available: 3 },
    { id: 'earliest-a', expiryDate: '2026-09-26', available: 3 },
  ], '2026-09-25');
  assert.equal(selected?.id, 'earliest-a');
});

test('inventory update schemas remain partial object schemas under the installed Zod version', () => {
  assert.equal(updateItemSchema.safeParse({ name: 'Updated name' }).success, true);
  assert.equal(updateItemSchema.safeParse({}).success, false);
  assert.equal(updateLocationSchema.safeParse({}).success, false);
});

test('item thresholds and stock adjustments reject invalid quantities', () => {
  assert.equal(createItemSchema.safeParse({
    code: 'MED-1', name: 'Medicine', itemType: 'MEDICATION', unitOfMeasure: 'tablet',
    minimumLevel: 12, maximumLevel: 4,
  }).success, false);
  assert.equal(adjustmentSchema.safeParse({
    itemId: '00000000-0000-4000-8000-000000000001',
    locationId: '00000000-0000-4000-8000-000000000002',
    direction: 'ADJUSTMENT_OUT', quantity: 0, reason: 'Count correction',
  }).success, false);
  assert.equal(adjustmentSchema.safeParse({
    itemId: '00000000-0000-4000-8000-000000000001',
    locationId: '00000000-0000-4000-8000-000000000002',
    direction: 'ADJUSTMENT_OUT', quantity: 1, reason: 'Count correction',
  }).success, true);
});

test('search validation rejects unsupported transaction types and requisition statuses', () => {
  assert.equal(transactionSearchSchema.safeParse({ transactionType: 'RECEIVED' }).success, false);
  assert.equal(requisitionSearchSchema.safeParse({ status: 'IN_PROGRESS' }).success, false);
  assert.equal(transactionSearchSchema.safeParse({ transactionType: 'DISPENSE' }).success, true);
  assert.equal(requisitionSearchSchema.safeParse({ status: 'PARTIALLY_FULFILLED' }).success, true);
});
