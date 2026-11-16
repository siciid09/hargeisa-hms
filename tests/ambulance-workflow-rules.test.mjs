import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  canTransitionVehicleStatus,
  hashRequest,
  isExpectedVersion,
  isUuid,
  isVehicleStatus,
  parsePage,
  transitionTrip,
  validateIdempotencyKey,
} from '../src/modules/ambulance/ambulance.rules.mjs';

test('ambulance trip transitions follow the implemented dispatch-to-completion workflow', () => {
  const path = [
    ['planned', 'start', 'en_route', 'started_at'],
    ['en_route', 'arrive_pickup', 'at_pickup', 'pickup_arrival_at'],
    ['at_pickup', 'load_patient', 'patient_loaded', 'patient_loaded_at'],
    ['patient_loaded', 'depart_pickup', 'in_transit', 'departed_pickup_at'],
    ['in_transit', 'arrive_destination', 'arrived', 'arrived_destination_at'],
    ['arrived', 'complete', 'completed', 'completed_at'],
  ];
  for (const [status, action, expectedStatus, expectedTimestamp] of path) {
    assert.deepEqual(transitionTrip(status, action), { ok: true, status: expectedStatus, timestamp: expectedTimestamp });
  }
  assert.deepEqual(transitionTrip('planned', 'complete'), { ok: false, reason: 'invalid_state', expected: 'arrived', actual: 'planned' });
  assert.deepEqual(transitionTrip('en_route', 'start'), { ok: false, reason: 'invalid_state', expected: 'planned', actual: 'en_route' });
  assert.deepEqual(transitionTrip('planned', 'unknown'), { ok: false, reason: 'unsupported_action' });
});

test('ambulance request hashing and list validation are deterministic and bounded', () => {
  assert.equal(hashRequest({ facilityId: 'x', body: { reason: 'urgent', patientId: 'p' } }), hashRequest({ body: { patientId: 'p', reason: 'urgent' }, facilityId: 'x' }));
  assert.notEqual(hashRequest({ reason: 'urgent' }), hashRequest({ reason: 'routine' }));
  assert.equal(validateIdempotencyKey('request-key-123'), true);
  assert.equal(validateIdempotencyKey('short'), false);
  assert.equal(isUuid('ae5cf227-f818-4dc3-bd5a-610b45ff8439'), true);
  assert.equal(isUuid('bad-id'), false);
  assert.equal(parsePage('500', 25, 100), 100);
  assert.equal(parsePage(undefined, 25, 100), 25);
});

test('vehicle lifecycle is controlled and mutable updates require a positive expected version', () => {
  assert.equal(isVehicleStatus('available'), true);
  assert.equal(isVehicleStatus('dispatched'), true);
  assert.equal(isVehicleStatus('random status'), false);
  assert.equal(canTransitionVehicleStatus('available', 'maintenance'), true);
  assert.equal(canTransitionVehicleStatus('maintenance', 'available'), true);
  assert.equal(canTransitionVehicleStatus('available', 'dispatched'), false);
  assert.equal(canTransitionVehicleStatus('dispatched', 'available'), false);
  assert.equal(isExpectedVersion(1), true);
  assert.equal(isExpectedVersion(0), false);
  assert.equal(isExpectedVersion('1'), false);
});

test('backend applies facility permission checks, server actors, transactions, audit, and replay before resource checks', async () => {
  const controller = await readFile(new URL('../src/modules/ambulance/ambulance.controller.ts', import.meta.url), 'utf8');
  const service = await readFile(new URL('../src/modules/ambulance/ambulance.service.ts', import.meta.url), 'utf8');
  assert.match(controller, /requirePermission\(req, PERMISSIONS\.AMBULANCE\.READ, \{ facilityId \}\)/);
  assert.match(controller, /requirePermission\(req, PERMISSIONS\.AMBULANCE\.CREATE, \{ facilityId \}\)/);
  assert.match(controller, /requirePermission\(req, PERMISSIONS\.AMBULANCE\.UPDATE/);
  assert.match(service, /function resolveActor\(client: PoolClient, scope: Scope\)/);
  assert.match(service, /requested_by,request_source/);
  assert.match(service, /authUserId: scope\.authUserId/);
  assert.match(service, /writeAuditEvent\(client/);
  assert.match(service, /pg_advisory_xact_lock/);
  assert.match(service, /if \(action\.replay\) return action\.replay;[\s\S]*?const result = await change\(client, actor\)/);
  assert.match(service, /f\.organization_id=\$1::uuid AND a\.facility_id=\$2::uuid/);
  assert.match(service, /ambulance.status !== 'available'/);
  assert.doesNotMatch(service, /body\.(requestedBy|dispatchStaffId\s*=|performedBy)/);
});
