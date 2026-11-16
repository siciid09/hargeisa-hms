import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertCylinderTransition,
  assertFaultTransition,
  assertSystemTransition,
  expectedVersion,
  hashRequest,
  validateIdempotencyKey,
} from '../src/modules/medical-gas/medical-gas.rules.mjs';

test('expected versions and idempotency keys reject malformed values', () => {
  assert.equal(expectedVersion(3), 3);
  for (const value of [0, -1, 1.5, 'not-a-version', null]) assert.throws(() => expectedVersion(value), /positive integer/);
  assert.equal(validateIdempotencyKey('request-key-123'), true);
  assert.equal(validateIdempotencyKey('short'), false);
  assert.equal(validateIdempotencyKey('   '), false);
});

test('request hashes use canonical object-key ordering and distinguish changed payloads', () => {
  assert.equal(hashRequest({ a: 1, nested: { z: 2, b: 3 } }), hashRequest({ nested: { b: 3, z: 2 }, a: 1 }));
  assert.notEqual(hashRequest({ a: 1 }), hashRequest({ a: 2 }));
});

test('system lifecycle uses explicit transitions and decommission is terminal', () => {
  assert.doesNotThrow(() => assertSystemTransition('commissioning', 'active'));
  assert.doesNotThrow(() => assertSystemTransition('active', 'maintenance'));
  assert.throws(() => assertSystemTransition('decommissioned', 'active'), /cannot transition/);
  assert.throws(() => assertSystemTransition('active', 'commissioning'), /cannot transition/);
});

test('unverified cylinders cannot be released directly as available', () => {
  assert.throws(() => assertCylinderTransition('unverified', 'available'), /cannot transition/);
  assert.doesNotThrow(() => assertCylinderTransition('unverified', 'quarantined'));
  assert.doesNotThrow(() => assertCylinderTransition('quarantined', 'available'));
  assert.throws(() => assertCylinderTransition('retired', 'available'), /cannot transition/);
});

test('fault workflow requires acknowledgement before resolution and closure after resolution', () => {
  assert.throws(() => assertFaultTransition('reported', 'resolved'), /cannot transition/);
  assert.doesNotThrow(() => assertFaultTransition('reported', 'acknowledged'));
  assert.doesNotThrow(() => assertFaultTransition('acknowledged', 'resolved'));
  assert.doesNotThrow(() => assertFaultTransition('resolved', 'closed'));
  assert.throws(() => assertFaultTransition('closed', 'acknowledged'), /cannot transition/);
});
