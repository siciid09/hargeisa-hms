import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_RECEIPT_BYTES,
  OUTPUT_LIMITS,
  classifyRecoveryObservation,
  classifySupervisorReceipt,
  createBoundedOutputCapture,
  createInitialSupervisorState,
  createPendingReceipt,
  createRunId,
  evaluateFixtureCleanup,
  isValidRunId,
  transitionSupervisorState,
} from './patient-profile-supervisor-protocol.mjs';

const runId = 'a'.repeat(32);

function evidence(overrides = {}) {
  return {
    supervisorDetachedConfirmed: true,
    supervisorAccepted: true,
    jobCreated: true,
    jobNameCollisionChecked: true,
    jobAclRestricted: true,
    jobKillOnJobCloseDisabled: true,
    jobHandleStatus: 'closed-after-zero',
    supervisorOwnedJobBeforeRelease: true,
    workerLaunched: true,
    workerAssigned: true,
    stdoutReaderStarted: true,
    stderrReaderStarted: true,
    gateReleased: true,
    parentExitConfirmed: true,
    parentExitCode: 0,
    parentExitSignal: null,
    processTreeExitConfirmed: true,
    activeJobMembers: 0,
    stdoutReaderStatus: 'complete',
    stderrReaderStatus: 'complete',
    shutdownAcknowledged: true,
    shutdownTimeoutExpired: false,
    terminationFallbackUsed: false,
    stdoutBytesRetained: 42,
    stdoutLimitExceeded: false,
    stderrBytesRetained: 17,
    stderrLimitExceeded: false,
    fixtureRunIdMatches: true,
    fixtureMarkerValidated: true,
    fixtureRootIdentityValidated: true,
    nodeModulesJunctionValidated: true,
    ...overrides,
  };
}

function successReceipt(overrides = {}) {
  return {
    schemaVersion: 1,
    runId,
    sequence: 10,
    status: 'terminal',
    state: 'terminal-success',
    diagnosticSucceeded: true,
    failureCode: null,
    evidence: evidence(),
    ...overrides,
  };
}

function pendingEvidenceFor(state) {
  const value = evidence({
    supervisorDetachedConfirmed: false,
    supervisorAccepted: false,
    jobCreated: false,
    jobNameCollisionChecked: false,
    jobAclRestricted: false,
    jobKillOnJobCloseDisabled: false,
    jobHandleStatus: 'not-created',
    supervisorOwnedJobBeforeRelease: false,
    workerLaunched: false,
    workerAssigned: false,
    stdoutReaderStarted: false,
    stderrReaderStarted: false,
    gateReleased: false,
    parentExitConfirmed: false,
    parentExitCode: null,
    parentExitSignal: null,
    processTreeExitConfirmed: false,
    activeJobMembers: null,
    stdoutReaderStatus: 'not-started',
    stderrReaderStatus: 'not-started',
    shutdownAcknowledged: null,
    shutdownTimeoutExpired: null,
    terminationFallbackUsed: false,
    stdoutBytesRetained: 0,
    stdoutLimitExceeded: false,
    stderrBytesRetained: 0,
    stderrLimitExceeded: false,
    fixtureRunIdMatches: false,
    fixtureMarkerValidated: false,
    fixtureRootIdentityValidated: false,
    nodeModulesJunctionValidated: false,
  });
  const milestones = {
    'supervisor-started': ['supervisorDetachedConfirmed'],
    'job-created': ['supervisorDetachedConfirmed', 'jobCreated', 'jobNameCollisionChecked', 'jobAclRestricted',
      'jobKillOnJobCloseDisabled', 'supervisorOwnedJobBeforeRelease'],
    'worker-launched': ['supervisorDetachedConfirmed', 'jobCreated', 'jobNameCollisionChecked', 'jobAclRestricted',
      'jobKillOnJobCloseDisabled', 'supervisorOwnedJobBeforeRelease', 'workerLaunched'],
    'worker-assigned': ['supervisorDetachedConfirmed', 'jobCreated', 'jobNameCollisionChecked', 'jobAclRestricted',
      'jobKillOnJobCloseDisabled', 'supervisorOwnedJobBeforeRelease', 'workerLaunched', 'workerAssigned'],
    'stdout-reader-active': ['supervisorDetachedConfirmed', 'jobCreated', 'jobNameCollisionChecked', 'jobAclRestricted',
      'jobKillOnJobCloseDisabled', 'supervisorOwnedJobBeforeRelease', 'workerLaunched', 'workerAssigned', 'stdoutReaderStarted'],
    'readers-active': ['supervisorDetachedConfirmed', 'jobCreated', 'jobNameCollisionChecked', 'jobAclRestricted',
      'jobKillOnJobCloseDisabled', 'supervisorOwnedJobBeforeRelease', 'workerLaunched', 'workerAssigned',
      'stdoutReaderStarted', 'stderrReaderStarted'],
    accepted: ['supervisorDetachedConfirmed', 'jobCreated', 'jobNameCollisionChecked', 'jobAclRestricted',
      'jobKillOnJobCloseDisabled', 'supervisorOwnedJobBeforeRelease', 'workerLaunched', 'workerAssigned',
      'stdoutReaderStarted', 'stderrReaderStarted', 'supervisorAccepted'],
    'gate-released': ['supervisorDetachedConfirmed', 'jobCreated', 'jobNameCollisionChecked', 'jobAclRestricted',
      'jobKillOnJobCloseDisabled', 'supervisorOwnedJobBeforeRelease', 'workerLaunched', 'workerAssigned',
      'stdoutReaderStarted', 'stderrReaderStarted', 'supervisorAccepted', 'gateReleased'],
    observing: ['supervisorDetachedConfirmed', 'jobCreated', 'jobNameCollisionChecked', 'jobAclRestricted',
      'jobKillOnJobCloseDisabled', 'supervisorOwnedJobBeforeRelease', 'workerLaunched', 'workerAssigned',
      'stdoutReaderStarted', 'stderrReaderStarted', 'supervisorAccepted', 'gateReleased'],
  };
  for (const key of milestones[state] ?? []) value[key] = true;
  if (['job-created', 'worker-launched', 'worker-assigned', 'stdout-reader-active', 'readers-active',
    'accepted', 'gate-released', 'observing'].includes(state)) value.jobHandleStatus = 'owned-open';
  if (['worker-assigned', 'stdout-reader-active', 'readers-active', 'accepted', 'gate-released', 'observing'].includes(state)) {
    value.activeJobMembers = 1;
  }
  if (['stdout-reader-active', 'readers-active', 'accepted', 'gate-released', 'observing'].includes(state)) {
    value.stdoutReaderStatus = 'active';
  }
  if (['readers-active', 'accepted', 'gate-released', 'observing'].includes(state)) value.stderrReaderStatus = 'active';
  return value;
}

function observation(overrides = {}) {
  return {
    runId,
    supervisorStatus: 'exited',
    supervisorDetachedConfirmed: true,
    jobStatus: 'open',
    jobNameCollisionChecked: true,
    jobAclRestricted: true,
    jobKillOnJobCloseDisabled: true,
    jobHandleStatus: 'closed-after-zero',
    supervisorOwnedJobBeforeRelease: true,
    activeJobMembers: 0,
    stdoutReaderStatus: 'complete',
    stderrReaderStatus: 'complete',
    shutdownAcknowledged: true,
    parentExitConfirmed: true,
    processTreeExitConfirmed: true,
    fixtureRunIdMatches: true,
    fixtureMarkerValidated: true,
    fixtureRootIdentityValidated: true,
    nodeModulesJunctionValidated: true,
    ...overrides,
  };
}

function classify(value, expectedRunId = runId, supervisorExitConfirmed = false) {
  const input = typeof value === 'string' || Buffer.isBuffer(value) || value instanceof Uint8Array
    ? value
    : JSON.stringify(value);
  return classifySupervisorReceipt(input, expectedRunId, supervisorExitConfirmed);
}

test('run IDs are compact cryptographic identifiers and comparisons are exact', () => {
  assert.match(createRunId(), /^[a-f0-9]{32}$/);
  assert.equal(isValidRunId(runId), true);
  assert.equal(isValidRunId('A'.repeat(32)), false);
  assert.equal(isValidRunId('a'.repeat(31)), false);
  assert.equal(isValidRunId(`${runId}\n`), false);
});

test('supervisor state transitions require assignment, both readers, and acceptance before gate release', () => {
  let state = createInitialSupervisorState(runId);
  for (const event of ['supervisor-started', 'job-created', 'worker-launched', 'worker-assigned', 'stdout-reader-active',
    'stderr-reader-active', 'responsibility-accepted', 'gate-released', 'observation-started']) {
    state = transitionSupervisorState(state, event);
  }
  assert.deepEqual(state, { runId, state: 'observing', sequence: 9 });
  assert.throws(() => transitionSupervisorState(createInitialSupervisorState(runId), 'gate-released'), /invalid-state-transition/);
  assert.throws(() => transitionSupervisorState({ runId, state: 'worker-assigned', sequence: 3 }, 'responsibility-accepted'), /invalid-state-transition/);
  assert.throws(() => transitionSupervisorState({ runId, state: 'job-created', sequence: 2 }, 'worker-assigned'), /invalid-state-transition/);
  assert.throws(() => transitionSupervisorState(state, 'terminal-success'), /complete-evidence/);
  assert.throws(() => transitionSupervisorState({ ...state, state: 'terminal-failure' }, 'observation-started'), /invalid-state-transition/);
  const terminal = transitionSupervisorState(state, 'terminal-success', evidence());
  assert.equal(terminal.state, 'terminal-success');
  assert.equal(terminal.sequence, 10);
});

test('pending lifecycle receipts accept only evidence consistent with their declared state', () => {
  const states = ['initialized', 'supervisor-started', 'job-created', 'worker-launched', 'worker-assigned',
    'stdout-reader-active', 'readers-active', 'accepted', 'gate-released', 'observing'];
  for (const state of states) {
    const receipt = createPendingReceipt({ runId, sequence: 2, state, failureCode: 'observation-timeout', evidence: pendingEvidenceFor(state) });
    const result = classify(receipt);
    assert.equal(result.valid, true, `${state} should accept its matching evidence`);
    assert.equal(result.receiptStatus, 'pending');
    assert.equal(result.diagnosticSucceeded, false);
    assert.equal(evaluateFixtureCleanup(result).eligible, false);
  }
});

test('pending receipts reject contradictory, incomplete, and out-of-order lifecycle evidence', () => {
  const invalidCases = [
    ['initialized', { supervisorDetachedConfirmed: true, jobCreated: true, jobNameCollisionChecked: true, jobAclRestricted: true,
      jobKillOnJobCloseDisabled: true, supervisorOwnedJobBeforeRelease: true, jobHandleStatus: 'owned-open' }, 'evidence-ahead-of-state'],
    ['initialized', { activeJobMembers: 0 }, 'evidence-ahead-of-state'],
    ['job-created', { jobHandleStatus: 'not-created' }, 'evidence-contradictory-job-handle'],
    ['worker-launched', { workerAssigned: true }, 'evidence-ahead-of-state'],
    ['worker-assigned', { parentExitConfirmed: true, parentExitCode: 0 }, 'evidence-ahead-of-state'],
    ['stdout-reader-active', { stderrReaderStarted: true, stderrReaderStatus: 'active' }, 'evidence-ahead-of-state'],
    ['readers-active', { stderrReaderStatus: 'not-started' }, 'evidence-reader-state-contradictory'],
    ['gate-released', { shutdownAcknowledged: true }, 'evidence-ahead-of-state'],
    ['observing', { gateReleased: false }, 'evidence-state-incomplete'],
  ];
  for (const [state, changes, expectedReason] of invalidCases) {
    const receipt = {
      schemaVersion: 1,
      runId,
      sequence: 3,
      status: 'pending',
      state,
      diagnosticSucceeded: false,
      failureCode: 'observation-timeout',
      evidence: { ...pendingEvidenceFor(state), ...changes },
    };
    const result = classify(receipt);
    assert.equal(result.valid, false, `${state} with ${Object.keys(changes).join(',')} must be rejected`);
    assert.equal(result.reason, expectedReason);
    assert.equal(result.diagnosticSucceeded, false);
    assert.equal(evaluateFixtureCleanup(result).eligible, false);
  }
});

test('pending receipts are valid observations but can never mean diagnostic success or permit cleanup', () => {
  const pending = createPendingReceipt({
    runId,
    sequence: 4,
    state: 'unresolved',
    failureCode: 'observation-timeout',
    evidence: evidence({
      gateReleased: false,
      parentExitConfirmed: false,
      parentExitCode: null,
      processTreeExitConfirmed: false,
      activeJobMembers: 1,
      stdoutReaderStatus: 'active',
      stderrReaderStatus: 'active',
      jobHandleStatus: 'owned-open',
      shutdownAcknowledged: null,
      shutdownTimeoutExpired: null,
    }),
  });
  const result = classify(pending);
  assert.equal(result.valid, true);
  assert.equal(result.receiptStatus, 'pending');
  assert.equal(result.diagnosticSucceeded, false);
  assert.equal(result.cleanupEligible, false);
  assert.equal(evaluateFixtureCleanup(result).eligible, false);
  assert.equal(evaluateFixtureCleanup(result).reason, 'receipt-not-terminal');
  assert.equal(classify({ ...pending, diagnosticSucceeded: true }).reason, 'pending-semantics-invalid');
});

test('terminal success requires complete evidence and independently confirmed supervisor exit for cleanup', () => {
  const result = classify(successReceipt());
  assert.equal(result.valid, true);
  assert.equal(result.receiptStatus, 'terminal');
  assert.equal(result.diagnosticSucceeded, false);
  assert.equal(evaluateFixtureCleanup(result).reason, 'supervisor-exit-unconfirmed');
  const supervisorExited = classify(successReceipt(), runId, true);
  assert.equal(supervisorExited.diagnosticSucceeded, true);
  assert.equal(evaluateFixtureCleanup(supervisorExited).eligible, true);

  for (const changed of [
    { parentExitConfirmed: false, parentExitCode: null, processTreeExitConfirmed: false, activeJobMembers: 1, jobHandleStatus: 'owned-open' },
    { processTreeExitConfirmed: false, activeJobMembers: 1, jobHandleStatus: 'owned-open' },
    { activeJobMembers: 1, processTreeExitConfirmed: false, jobHandleStatus: 'owned-open' },
    { stdoutReaderStatus: 'unavailable' },
    { stderrReaderStatus: 'active' },
    { shutdownAcknowledged: false },
    { shutdownTimeoutExpired: true, shutdownAcknowledged: false },
    { terminationFallbackUsed: true },
    { fixtureMarkerValidated: false },
    { fixtureRootIdentityValidated: false },
    { nodeModulesJunctionValidated: false },
  ]) {
    const invalid = classify(successReceipt({ evidence: evidence(changed) }));
    assert.equal(invalid.valid, false);
    assert.equal(invalid.diagnosticSucceeded, false);
    assert.equal(evaluateFixtureCleanup(invalid).eligible, false);
  }
});

test('malformed, contradictory, cross-run, unknown-property, and oversized receipts fail closed', () => {
  assert.equal(classifySupervisorReceipt('{', runId).reason, 'receipt-invalid-json');
  assert.equal(classifySupervisorReceipt('x'.repeat(MAX_RECEIPT_BYTES + 1), runId).reason, 'receipt-too-large');
  assert.equal(classifySupervisorReceipt(successReceipt(), runId).reason, 'receipt-invalid-shape');
  assert.equal(classify(successReceipt({ runId: 'b'.repeat(32) })).reason, 'receipt-identity-invalid');
  assert.equal(classify({ ...successReceipt(), rawPath: 'C:\\synthetic\\private' }).reason, 'receipt-invalid-shape');
  assert.equal(classify(successReceipt({ diagnosticSucceeded: false })).reason, 'success-semantics-invalid');
  assert.equal(classify(successReceipt({ evidence: evidence({ parentExitCode: 1 }) })).reason, 'success-semantics-invalid');
  assert.equal(classify(successReceipt({ evidence: evidence({ stdoutLimitExceeded: true }) })).reason, 'success-semantics-invalid');
  assert.equal(classify(successReceipt({ evidence: evidence({ stdoutReaderStatus: 'complete', workerLaunched: false }) })).reason, 'evidence-reader-before-assignment');
  const exposed = JSON.stringify(classify({ ...successReceipt(), secret: 'synthetic-token' }));
  assert.doesNotMatch(exposed, /synthetic-token|private/);
});

test('cleanup remains blocked on every missing ownership or lifecycle proof', () => {
  const blocked = [
    [{ fixtureRunIdMatches: false }, 'fixture-ownership-unconfirmed'],
    [{ fixtureMarkerValidated: false }, 'fixture-ownership-unconfirmed'],
    [{ fixtureRootIdentityValidated: false }, 'fixture-ownership-unconfirmed'],
    [{ nodeModulesJunctionValidated: false }, 'fixture-ownership-unconfirmed'],
    [{ parentExitConfirmed: false, parentExitCode: null, processTreeExitConfirmed: false, activeJobMembers: 1, jobHandleStatus: 'owned-open' }, 'parent-exit-unconfirmed'],
    [{ processTreeExitConfirmed: false, activeJobMembers: 0, jobHandleStatus: 'owned-open' }, 'job-handle-close-unconfirmed'],
    [{ activeJobMembers: 1, processTreeExitConfirmed: false, jobHandleStatus: 'owned-open' }, 'job-handle-close-unconfirmed'],
    [{ stdoutReaderStatus: 'unavailable' }, 'stream-completion-unconfirmed'],
    [{ stderrReaderStatus: 'active' }, 'stream-completion-unconfirmed'],
    [{ shutdownAcknowledged: false }, 'shutdown-unconfirmed'],
    [{ shutdownTimeoutExpired: true, shutdownAcknowledged: false }, 'shutdown-unconfirmed'],
    [{ terminationFallbackUsed: true }, 'termination-fallback-used'],
    [{ jobHandleStatus: 'owned-open' }, 'job-handle-close-unconfirmed'],
  ];
  for (const [changes, expectedReason] of blocked) {
    const receipt = successReceipt({ state: 'terminal-failure', diagnosticSucceeded: false, failureCode: 'unknown', evidence: evidence(changes) });
    const classification = classify(receipt, runId, true);
    assert.equal(classification.valid, true, `${expectedReason} should remain a well-formed terminal failure`);
    assert.deepEqual(evaluateFixtureCleanup(classification), { eligible: false, reason: expectedReason });
  }
});

test('recovery observations remain pending until supervisor, job, streams, shutdown, and ownership are resolved', () => {
  const cases = [
    [observation({ supervisorStatus: 'alive', activeJobMembers: 1 }), 'supervisor-and-worker-active'],
    [observation({ supervisorStatus: 'alive' }), 'supervisor-still-active'],
    [observation({ activeJobMembers: 2 }), 'worker-still-active'],
    [observation({ supervisorStatus: 'unknown' }), 'recovery-state-unresolved'],
    [observation({ jobStatus: 'not-found' }), 'job-identity-unverified'],
    [observation({ stderrReaderStatus: 'unavailable' }), 'stream-evidence-incomplete'],
    [observation({ shutdownAcknowledged: null }), 'shutdown-evidence-incomplete'],
    [observation({ parentExitConfirmed: null }), 'parent-exit-unconfirmed'],
    [observation({ processTreeExitConfirmed: null }), 'tree-exit-unconfirmed'],
    [observation({ fixtureMarkerValidated: false }), 'fixture-ownership-unconfirmed'],
    [observation(), 'recovery-terminal-candidate'],
  ];
  for (const [input, expected] of cases) {
    const result = classifyRecoveryObservation(input, runId);
    assert.equal(result.status, expected);
    assert.equal(result.diagnosticSucceeded, false);
    assert.equal(result.cleanupEligible, false);
  }
  assert.equal(classifyRecoveryObservation({ ...observation(), extra: true }, runId).status, 'recovery-observation-invalid');
  assert.equal(classifyRecoveryObservation(observation(), 'b'.repeat(32)).status, 'recovery-identity-mismatch');
  assert.equal(classifyRecoveryObservation(observation({ runId: 'b'.repeat(32) }), runId).status, 'recovery-identity-mismatch');
});

test('replayed recovery observations remain non-authoritative pending candidates', () => {
  const input = observation();
  const first = classifyRecoveryObservation(input, runId);
  const replay = classifyRecoveryObservation(input, runId);
  assert.equal(first.status, 'recovery-terminal-candidate');
  assert.deepEqual(replay, first);
  assert.equal(replay.diagnosticSucceeded, false);
  assert.equal(replay.cleanupEligible, false);
});

test('bounded capture retains only the configured prefix and continues accounting drained bytes', () => {
  const capture = createBoundedOutputCapture(4);
  assert.deepEqual(capture.write(Buffer.from('abcd')), { drainedBytes: 4, retainedBytes: 4, discardedBytes: 0 });
  assert.deepEqual(capture.write(Buffer.from('secret')), { drainedBytes: 6, retainedBytes: 0, discardedBytes: 6 });
  capture.markReaderCompleted();
  assert.deepEqual(capture.snapshot(), {
    retainedBytes: 4,
    bytesObserved: 10,
    limitExceeded: true,
    readerCompleted: true,
  });
  assert.ok(OUTPUT_LIMITS.stdout < MAX_RECEIPT_BYTES * 3);
  assert.ok(OUTPUT_LIMITS.stderr < MAX_RECEIPT_BYTES);
  assert.doesNotMatch(JSON.stringify(capture.snapshot()), /abcd|secret/);
  assert.throws(() => createBoundedOutputCapture(0), /invalid-output-limit/);
});

