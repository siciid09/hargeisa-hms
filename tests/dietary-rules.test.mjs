import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  canonicalRequestJson,
  isAdultAtDate,
  isDietaryReviewCurrent,
  isDietaryServiceTransitionAllowed,
} from '../src/modules/dietary/dietary.rules.mjs';
import {
  dietaryHoldInput,
  dietaryOrderInput,
  dietaryServiceAcknowledgmentInput,
  dietaryServiceActionInput,
} from '../src/modules/dietary/dietary.validation.ts';

test('meal service transition rules permit only explicit forward and hold outcomes', () => {
  assert.equal(isDietaryServiceTransitionAllowed('due', 'prepared'), true);
  assert.equal(isDietaryServiceTransitionAllowed('prepared', 'dispatched'), true);
  assert.equal(isDietaryServiceTransitionAllowed('dispatched', 'delivered'), true);
  assert.equal(isDietaryServiceTransitionAllowed('prepared', 'held'), true);
  assert.equal(isDietaryServiceTransitionAllowed('held', 'due'), true);
  assert.equal(isDietaryServiceTransitionAllowed('held', 'prepared'), true);
  assert.equal(isDietaryServiceTransitionAllowed('delivered', 'corrected'), true);
  assert.equal(isDietaryServiceTransitionAllowed('not_served', 'corrected'), true);
  assert.equal(isDietaryServiceTransitionAllowed('corrected', 'prepared'), false);
  assert.equal(isDietaryServiceTransitionAllowed('not_served', 'prepared'), false);
  assert.equal(isDietaryServiceTransitionAllowed('invented', 'delivered'), false);
});

test('adult eligibility uses calendar birthday, not approximate day counts', () => {
  const reference = new Date('2026-10-04T12:00:00.000Z');
  assert.equal(isAdultAtDate('2008-10-04', 18, reference), true);
  assert.equal(isAdultAtDate('2008-10-05', 18, reference), false);
  assert.equal(isAdultAtDate(null, 18, reference), false);
  assert.equal(isAdultAtDate('2000-01-01', null, reference), false);
});

test('a clarification is current only for the unchanged canonical allergy snapshot and order version', () => {
  const current = { result: 'clarified', allergy_fingerprint: 'f'.repeat(64), order_version_id: 'order-v2' };
  assert.equal(isDietaryReviewCurrent(current, 'f'.repeat(64), 'order-v2'), true);
  assert.equal(isDietaryReviewCurrent(current, 'a'.repeat(64), 'order-v2'), false);
  assert.equal(isDietaryReviewCurrent(current, 'f'.repeat(64), 'order-v3'), false);
  assert.equal(isDietaryReviewCurrent({ ...current, result: 'hold' }, 'f'.repeat(64), 'order-v2'), false);
});

test('idempotency request canonicalization is stable across object key order', () => {
  assert.equal(canonicalRequestJson({ b: 2, a: { y: true, x: null } }), canonicalRequestJson({ a: { x: null, y: true }, b: 2 }));
  assert.notEqual(canonicalRequestJson({ a: 1 }), canonicalRequestJson({ a: '1' }));
});

test('strict request contracts reject client actor fields and invalid hold scope', () => {
  const ids = {
    facilityId: '11111111-1111-4111-8111-111111111111',
    patientId: '22222222-2222-4222-8222-222222222222',
    encounterId: '33333333-3333-4333-8333-333333333333',
    admissionId: '44444444-4444-4444-8444-444444444444',
    dietCatalogId: '55555555-5555-4555-8555-555555555555',
  };
  const order = { ...ids, effectiveFrom: '2026-10-04T12:00:00.000Z' };
  assert.equal(dietaryOrderInput.safeParse(order).success, true);
  assert.equal(dietaryOrderInput.safeParse({ ...order, actorUserId: ids.patientId }).success, false);
  assert.equal(dietaryHoldInput.safeParse({ ...ids, scope: 'meal_window', reason: 'Clarify after procedure' }).success, false);
  assert.equal(dietaryHoldInput.safeParse({ ...ids, scope: 'all_meals', mealWindowId: ids.dietCatalogId, reason: 'NPO order' }).success, false);
  assert.equal(dietaryServiceActionInput.safeParse({ expectedVersion: 1, orderVersion: 1, authUserId: ids.patientId }).success, false);
  assert.equal(dietaryServiceActionInput.safeParse({ expectedVersion: 1, orderVersion: 1, receiverName: 'spoofed receiver' }).success, false);
  assert.equal(dietaryServiceAcknowledgmentInput.safeParse({ expectedVersion: 1, orderVersion: 1, receiverName: 'signed receiver' }).success, true);
});

test('migration remains additive, unseeded with clinical policy, and protects workflow history', async () => {
  const sql = await readFile(new URL('../database/migrations/20261004_dietary_nutrition_workflow.sql', import.meta.url), 'utf8');
  assert.match(sql, /^BEGIN;\s/);
  assert.match(sql, /COMMIT;\s*$/);
  for (const table of [
    'dietary_configurations', 'dietary_eligible_wards', 'dietary_meal_windows', 'dietary_catalog_items',
    'dietary_order_series', 'dietary_order_versions', 'dietary_clinical_holds', 'dietary_service_reviews',
    'dietary_meal_services', 'dietary_meal_service_events', 'dietary_action_requests',
  ]) assert.match(sql, new RegExp(`CREATE TABLE hms\\.${table}\\b`));
  assert.match(sql, /CREATE UNIQUE INDEX dietary_order_series_one_active_admission_uq/);
  assert.match(sql, /CREATE UNIQUE INDEX dietary_catalog_scope_code_uq[\s\S]*?ON hms\.dietary_catalog_items \(organization_id, coalesce\(facility_id,[\s\S]*?, code\);/);
  assert.match(sql, /CREATE TRIGGER dietary_order_versions_append_only/);
  assert.match(sql, /CREATE TRIGGER dietary_service_events_append_only/);
  assert.match(sql, /CREATE CONSTRAINT TRIGGER dietary_order_pointer_consistency/);
  assert.match(sql, /CREATE TRIGGER dietary_meal_services_transition_guard/);
  assert.match(sql, /CREATE TRIGGER dietary_action_requests_guard/);
  assert.match(sql, /INSERT INTO hms\.permissions/);
  assert.doesNotMatch(sql, /INSERT INTO hms\.dietary_(?:catalog_items|meal_windows|eligible_wards|configurations)/);
  assert.doesNotMatch(sql, /INSERT INTO hms\.role_permissions|UPDATE hms\.role_permissions/);
});
