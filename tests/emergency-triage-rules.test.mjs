import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  ARRIVAL_MODES,
  CONSCIOUSNESS_LEVELS,
  EMERGENCY_STATES,
  TRIAGE_DISPOSITIONS,
  canTransitionEmergency,
  dispositionOwner,
  isAcuityValid,
  isArrivalModeValid,
  isConsciousnessLevelValid,
  isEmergencyState,
  isPainScoreValid,
} from '../src/modules/emergency-events/emergency-workflow.rules.ts';

test('approved Emergency states and transition graph are bounded', () => {
  assert.deepEqual(EMERGENCY_STATES, ['awaiting_triage','triaged','awaiting_provider','in_care','observation','disposition_pending','closed','cancelled','legacy_unclassified']);
  assert.equal(canTransitionEmergency('awaiting_triage', 'triaged'), true);
  assert.equal(canTransitionEmergency('triaged', 'awaiting_provider'), true);
  assert.equal(canTransitionEmergency('in_care', 'observation'), true);
  assert.equal(canTransitionEmergency('observation', 'in_care'), true);
  assert.equal(canTransitionEmergency('disposition_pending', 'observation'), true);
  assert.equal(canTransitionEmergency('legacy_unclassified', 'awaiting_triage'), true);
  assert.equal(canTransitionEmergency('awaiting_triage', 'closed'), false);
  assert.equal(canTransitionEmergency('closed', 'in_care'), false);
  assert.equal(canTransitionEmergency('cancelled', 'awaiting_triage'), false);
  assert.equal(isEmergencyState('invented_state'), false);
});

test('all approved dispositions map only to their owning destination workflow', () => {
  assert.deepEqual(TRIAGE_DISPOSITIONS, ['discharged','admitted','transferred','LWBS','LAMA','deceased']);
  assert.equal(dispositionOwner('admitted'), 'admissions');
  assert.equal(dispositionOwner('transferred'), 'transfers');
  assert.equal(dispositionOwner('discharged'), 'discharges');
  for (const value of ['LWBS','LAMA','deceased']) assert.equal(dispositionOwner(value), null);
  assert.equal(dispositionOwner('unknown'), null);
});

test('acuity and pain values enforce the approved scales', () => {
  for (let level = 1; level <= 5; level += 1) assert.equal(isAcuityValid(level), true);
  for (const level of [0, 6, 2.5, '1', null]) assert.equal(isAcuityValid(level), false);
  for (let pain = 0; pain <= 10; pain += 1) assert.equal(isPainScoreValid(pain), true);
  for (const pain of [-1, 11, Infinity, '2']) assert.equal(isPainScoreValid(pain), false);
  assert.equal(isPainScoreValid(null), true);
});

test('arrival-mode and consciousness vocabularies reject unrecognized values', () => {
  assert.deepEqual(ARRIVAL_MODES, ['walk_in','ambulance','private_vehicle','interfacility_transfer','referral','police','other','unknown']);
  assert.deepEqual(CONSCIOUSNESS_LEVELS, ['alert','responds_to_voice','responds_to_pain','unresponsive','unable_to_assess']);
  for (const value of ARRIVAL_MODES) assert.equal(isArrivalModeValid(value), true);
  for (const value of CONSCIOUSNESS_LEVELS) assert.equal(isConsciousnessLevelValid(value), true);
  assert.equal(isArrivalModeValid('helicopter_code'), false);
  assert.equal(isConsciousnessLevelValid('coma'), false);
});

test('API has no clinical hard-delete handlers and Triage permission constants use the canonical family', () => {
  const eventRoute = readFileSync('src/app/api/v1/emergency-events/[emergencyEventId]/route.ts', 'utf8');
  const triageRoute = readFileSync('src/app/api/v1/triage-assessments/[triageAssessmentId]/route.ts', 'utf8');
  const permissions = readFileSync('src/lib/permission-codes.ts', 'utf8');
  assert.doesNotMatch(eventRoute, /export\s+async\s+function\s+DELETE/);
  assert.doesNotMatch(triageRoute, /export\s+async\s+function\s+DELETE/);
  assert.match(permissions, /TRIAGE:\s*\{\s*READ:\s*'triage_assessments\.read',\s*CREATE:\s*'triage_assessments\.create',\s*UPDATE:\s*'triage_assessments\.update',\s*DELETE:\s*'triage_assessments\.delete'/s);
});
