import { randomBytes } from 'node:crypto';

export const SUPERVISOR_PROTOCOL_VERSION = 1;
export const MAX_RECEIPT_BYTES = 32 * 1024;
export const OUTPUT_LIMITS = Object.freeze({ stdout: 64 * 1024, stderr: 16 * 1024 });

const RUN_ID_PATTERN = /^[a-f0-9]{32}$/;
const RECEIPT_STATES = new Set([
  'initialized', 'supervisor-started', 'job-created', 'worker-launched', 'worker-assigned',
  'stdout-reader-active', 'readers-active', 'accepted', 'gate-released',
  'observing', 'unresolved', 'terminal-success', 'terminal-failure',
]);
const CLASSIFIED_RECEIPTS = new WeakSet();
const PENDING_STATES = new Set([
  'initialized', 'supervisor-started', 'job-created', 'worker-launched', 'worker-assigned',
  'stdout-reader-active', 'readers-active', 'accepted', 'gate-released',
  'observing', 'unresolved',
]);
const ORDERED_PENDING_STATES = Object.freeze([
  'initialized', 'supervisor-started', 'job-created', 'worker-launched',
  'worker-assigned', 'stdout-reader-active', 'readers-active', 'accepted',
  'gate-released', 'observing',
]);
const FAILURE_CODES = new Set([
  'supervisor-start-failed', 'job-create-failed', 'job-name-collision',
  'worker-start-failed', 'worker-assignment-failed', 'reader-start-failed',
  'responsibility-not-accepted', 'gate-release-failed', 'observation-timeout',
  'supervisor-lost', 'worker-exit-failed', 'shutdown-unacknowledged',
  'stream-incomplete', 'output-limit-exceeded', 'ownership-unverified',
  'protocol-invalid', 'unknown',
]);
const SIGNALS = new Set([
  'SIGABRT', 'SIGBREAK', 'SIGBUS', 'SIGFPE', 'SIGHUP', 'SIGILL', 'SIGINT',
  'SIGKILL', 'SIGPIPE', 'SIGQUIT', 'SIGSEGV', 'SIGTERM',
]);

const RECEIPT_KEYS = [
  'schemaVersion', 'runId', 'sequence', 'status', 'state',
  'diagnosticSucceeded', 'failureCode', 'evidence',
];
const EVIDENCE_KEYS = [
  'supervisorDetachedConfirmed', 'supervisorAccepted', 'jobCreated',
  'jobNameCollisionChecked', 'jobAclRestricted', 'jobKillOnJobCloseDisabled',
  'jobHandleStatus', 'supervisorOwnedJobBeforeRelease', 'workerLaunched', 'workerAssigned', 'stdoutReaderStarted', 'stderrReaderStarted',
  'gateReleased', 'parentExitConfirmed', 'parentExitCode', 'parentExitSignal',
  'processTreeExitConfirmed', 'activeJobMembers', 'stdoutReaderStatus',
  'stderrReaderStatus', 'shutdownAcknowledged', 'shutdownTimeoutExpired',
  'terminationFallbackUsed', 'stdoutBytesRetained', 'stdoutLimitExceeded',
  'stderrBytesRetained', 'stderrLimitExceeded', 'fixtureRunIdMatches',
  'fixtureMarkerValidated', 'fixtureRootIdentityValidated',
  'nodeModulesJunctionValidated',
];
const OBSERVATION_KEYS = [
  'runId', 'supervisorStatus', 'supervisorDetachedConfirmed', 'jobStatus', 'jobNameCollisionChecked',
  'jobAclRestricted', 'jobKillOnJobCloseDisabled', 'jobHandleStatus', 'supervisorOwnedJobBeforeRelease', 'activeJobMembers', 'stdoutReaderStatus',
  'stderrReaderStatus', 'shutdownAcknowledged', 'parentExitConfirmed',
  'processTreeExitConfirmed', 'fixtureRunIdMatches', 'fixtureMarkerValidated',
  'fixtureRootIdentityValidated', 'nodeModulesJunctionValidated',
];
const READER_STATES = new Set(['not-started', 'active', 'complete', 'unavailable']);
const JOB_HANDLE_STATES = new Set(['not-created', 'owned-open', 'closed-after-zero', 'lost-on-supervisor-exit', 'unknown']);
const nullableBoolean = (value) => value === null || typeof value === 'boolean';
const isPlainRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const exactKeys = (value, keys) => isPlainRecord(value) &&
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const safeInteger = (value, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= 0 && value <= max;

export function createRunId() {
  return randomBytes(16).toString('hex');
}

export function isValidRunId(value) {
  return typeof value === 'string' && RUN_ID_PATTERN.test(value);
}

export function createInitialSupervisorState(runId) {
  if (!isValidRunId(runId)) throw new TypeError('invalid-run-id');
  return Object.freeze({ runId, state: 'initialized', sequence: 0 });
}

const NEXT_STATES = Object.freeze({
  'supervisor-started': { initialized: 'supervisor-started' },
  'job-created': { 'supervisor-started': 'job-created' },
  'worker-launched': { 'job-created': 'worker-launched' },
  'worker-assigned': { 'worker-launched': 'worker-assigned' },
  'stdout-reader-active': { 'worker-assigned': 'stdout-reader-active' },
  'stderr-reader-active': { 'stdout-reader-active': 'readers-active' },
  'responsibility-accepted': { 'readers-active': 'accepted' },
  'gate-released': { accepted: 'gate-released' },
  'observation-started': { 'gate-released': 'observing', unresolved: 'observing' },
  'observation-timeout': {
    initialized: 'unresolved', 'supervisor-started': 'unresolved', 'job-created': 'unresolved',
    'worker-launched': 'unresolved', 'worker-assigned': 'unresolved', 'stdout-reader-active': 'unresolved',
    'readers-active': 'unresolved', accepted: 'unresolved',
    'gate-released': 'unresolved', observing: 'unresolved',
  },
  'terminal-failure': Object.fromEntries([...PENDING_STATES].map((state) => [state, 'terminal-failure'])),
  'terminal-success': { observing: 'terminal-success', unresolved: 'terminal-success' },
});

export function transitionSupervisorState(current, event, terminalEvidence) {
  if (!isPlainRecord(current) || !exactKeys(current, ['runId', 'state', 'sequence']) ||
      !isValidRunId(current.runId) || !RECEIPT_STATES.has(current.state) || !safeInteger(current.sequence, 1_000_000)) {
    throw new TypeError('invalid-supervisor-state');
  }
  if (event === 'terminal-success') {
    if (!['observing', 'unresolved'].includes(current.state) || validateEvidence(terminalEvidence) ||
        !hasSuccessfulEvidence(terminalEvidence)) {
      throw new TypeError('terminal-success-requires-complete-evidence');
    }
    return Object.freeze({ runId: current.runId, state: 'terminal-success', sequence: current.sequence + 1 });
  }
  const next = NEXT_STATES[event]?.[current.state];
  if (!next) throw new TypeError('invalid-state-transition');
  return Object.freeze({ runId: current.runId, state: next, sequence: current.sequence + 1 });
}

function encodeReceiptInput(input) {
  if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
    if (input.byteLength > MAX_RECEIPT_BYTES) return { error: 'receipt-too-large' };
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(input) };
    } catch {
      return { error: 'receipt-invalid-encoding' };
    }
  }
  if (typeof input === 'string') {
    if (Buffer.byteLength(input, 'utf8') > MAX_RECEIPT_BYTES) return { error: 'receipt-too-large' };
    return { text: input };
  }
  return { error: 'receipt-invalid-shape' };
}

function validateEvidence(value) {
  if (!exactKeys(value, EVIDENCE_KEYS)) return 'evidence-invalid-shape';
  for (const key of [
    'supervisorDetachedConfirmed', 'supervisorAccepted', 'jobCreated',
    'jobNameCollisionChecked', 'jobAclRestricted', 'jobKillOnJobCloseDisabled',
    'supervisorOwnedJobBeforeRelease', 'workerLaunched', 'workerAssigned', 'stdoutReaderStarted', 'stderrReaderStarted',
    'gateReleased', 'parentExitConfirmed', 'processTreeExitConfirmed',
    'stdoutLimitExceeded', 'stderrLimitExceeded', 'terminationFallbackUsed',
    'fixtureRunIdMatches', 'fixtureMarkerValidated', 'fixtureRootIdentityValidated',
    'nodeModulesJunctionValidated',
  ]) {
    if (typeof value[key] !== 'boolean') return 'evidence-invalid-type';
  }
  if (!nullableBoolean(value.shutdownAcknowledged) || !nullableBoolean(value.shutdownTimeoutExpired)) return 'evidence-invalid-type';
  if (value.parentExitCode !== null && (!Number.isInteger(value.parentExitCode) || value.parentExitCode < 0 || value.parentExitCode > 0xffffffff)) return 'evidence-invalid-exit-code';
  if (value.parentExitSignal !== null && !SIGNALS.has(value.parentExitSignal)) return 'evidence-invalid-signal';
  if (value.parentExitConfirmed) {
    if ((value.parentExitCode === null) === (value.parentExitSignal === null)) return 'evidence-contradictory-exit';
  } else if (value.parentExitCode !== null || value.parentExitSignal !== null) return 'evidence-contradictory-exit';
  if (value.activeJobMembers !== null && !safeInteger(value.activeJobMembers, 1_000_000)) return 'evidence-invalid-member-count';
  if (!JOB_HANDLE_STATES.has(value.jobHandleStatus)) return 'evidence-invalid-job-handle-state';
  if (!value.jobCreated && !['not-created', 'unknown'].includes(value.jobHandleStatus)) return 'evidence-contradictory-job-handle';
  if (value.jobCreated && value.jobHandleStatus === 'not-created') return 'evidence-contradictory-job-handle';
  if (value.jobHandleStatus === 'closed-after-zero' && (value.activeJobMembers !== 0 || !value.processTreeExitConfirmed)) return 'evidence-job-handle-closed-before-zero';
  if (value.processTreeExitConfirmed && (!value.jobCreated || value.activeJobMembers !== 0 || !value.parentExitConfirmed)) return 'evidence-contradictory-tree-exit';
  if (!READER_STATES.has(value.stdoutReaderStatus) || !READER_STATES.has(value.stderrReaderStatus)) return 'evidence-invalid-reader-state';
  for (const [startedKey, statusKey] of [['stdoutReaderStarted', 'stdoutReaderStatus'], ['stderrReaderStarted', 'stderrReaderStatus']]) {
    if (value[statusKey] === 'not-started' && value[startedKey]) return 'evidence-reader-state-contradictory';
    if (value[statusKey] !== 'not-started' && !value[startedKey]) return 'evidence-reader-state-contradictory';
  }
  if ((value.stdoutReaderStarted || value.stderrReaderStarted) && !(value.workerLaunched && value.workerAssigned)) return 'evidence-reader-before-assignment';
  if (value.shutdownAcknowledged === true && !value.workerLaunched) return 'evidence-shutdown-without-worker';
  if (value.shutdownAcknowledged === true && value.shutdownTimeoutExpired === true) return 'evidence-shutdown-status-contradictory';
  if ((value.shutdownAcknowledged === true || value.shutdownTimeoutExpired === true) && !value.gateReleased) return 'evidence-shutdown-before-gate';
  if ((value.stdoutBytesRetained > 0 || value.stdoutLimitExceeded) && !value.stdoutReaderStarted) return 'evidence-output-before-reader';
  if ((value.stderrBytesRetained > 0 || value.stderrLimitExceeded) && !value.stderrReaderStarted) return 'evidence-output-before-reader';
  if (!safeInteger(value.stdoutBytesRetained, OUTPUT_LIMITS.stdout) || !safeInteger(value.stderrBytesRetained, OUTPUT_LIMITS.stderr)) return 'evidence-invalid-output-count';
  if (value.workerLaunched && !(value.supervisorDetachedConfirmed && value.jobCreated && value.jobNameCollisionChecked &&
      value.jobAclRestricted && value.jobKillOnJobCloseDisabled)) return 'evidence-launch-safety-prerequisite-missing';
  if (value.supervisorOwnedJobBeforeRelease && !(value.supervisorDetachedConfirmed && value.jobCreated && value.jobNameCollisionChecked &&
      value.jobAclRestricted && value.jobKillOnJobCloseDisabled)) return 'evidence-supervisor-job-ownership-invalid';
  if (value.workerAssigned && !(value.jobCreated && value.workerLaunched)) return 'evidence-assignment-order-invalid';
  if (value.supervisorAccepted && !(value.supervisorDetachedConfirmed && value.jobCreated && value.jobNameCollisionChecked &&
      value.jobAclRestricted && value.jobKillOnJobCloseDisabled && value.supervisorOwnedJobBeforeRelease &&
      value.workerAssigned && value.stdoutReaderStarted && value.stderrReaderStarted)) {
    return 'evidence-acceptance-order-invalid';
  }
  if (value.gateReleased && !(value.supervisorAccepted && value.supervisorOwnedJobBeforeRelease && value.workerAssigned && value.stdoutReaderStarted && value.stderrReaderStarted)) {
    return 'evidence-gate-order-invalid';
  }
  if (value.stdoutReaderStatus === 'complete' && !value.workerLaunched) return 'evidence-reader-without-worker';
  if (value.stderrReaderStatus === 'complete' && !value.workerLaunched) return 'evidence-reader-without-worker';
  return null;
}

function validateEvidenceForPendingState(state, evidence) {
  if (state === 'unresolved') return null;

  const requirements = {
    initialized: [],
    'supervisor-started': ['supervisorDetachedConfirmed'],
    'job-created': ['supervisorDetachedConfirmed', 'jobCreated', 'jobNameCollisionChecked', 'jobAclRestricted',
      'jobKillOnJobCloseDisabled', 'supervisorOwnedJobBeforeRelease'],
    'worker-launched': ['supervisorDetachedConfirmed', 'jobCreated', 'jobNameCollisionChecked', 'jobAclRestricted',
      'jobKillOnJobCloseDisabled', 'supervisorOwnedJobBeforeRelease', 'workerLaunched'],
    'worker-assigned': ['supervisorDetachedConfirmed', 'jobCreated', 'jobNameCollisionChecked', 'jobAclRestricted',
      'jobKillOnJobCloseDisabled', 'supervisorOwnedJobBeforeRelease', 'workerLaunched', 'workerAssigned'],
    'stdout-reader-active': ['supervisorDetachedConfirmed', 'jobCreated', 'jobNameCollisionChecked', 'jobAclRestricted',
      'jobKillOnJobCloseDisabled', 'supervisorOwnedJobBeforeRelease', 'workerLaunched', 'workerAssigned',
      'stdoutReaderStarted'],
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
  const required = requirements[state];
  if (!required) return 'receipt-state-invalid';
  if (required.some((key) => evidence[key] !== true)) return 'evidence-state-incomplete';

  const rank = ORDERED_PENDING_STATES.indexOf(state);
  const laterMilestones = [
    ['supervisorDetachedConfirmed', 1],
    ['jobCreated', 2], ['jobNameCollisionChecked', 2], ['jobAclRestricted', 2],
    ['jobKillOnJobCloseDisabled', 2], ['supervisorOwnedJobBeforeRelease', 2],
    ['workerLaunched', 3], ['workerAssigned', 4], ['stdoutReaderStarted', 5],
    ['stderrReaderStarted', 6], ['supervisorAccepted', 7], ['gateReleased', 8],
  ];
  if (laterMilestones.some(([key, milestone]) => rank < milestone && evidence[key] === true)) {
    return 'evidence-ahead-of-state';
  }
  if (rank < 2 && (evidence.activeJobMembers !== null || evidence.jobHandleStatus !== 'not-created')) {
    return 'evidence-ahead-of-state';
  }
  if (rank < 9 && (evidence.parentExitConfirmed || evidence.processTreeExitConfirmed ||
      evidence.jobHandleStatus === 'closed-after-zero' || evidence.stdoutReaderStatus === 'complete' ||
      evidence.stderrReaderStatus === 'complete' || evidence.shutdownAcknowledged !== null ||
      evidence.shutdownTimeoutExpired !== null || evidence.terminationFallbackUsed)) {
    return 'evidence-ahead-of-state';
  }
  if (state !== 'unresolved' && evidence.jobHandleStatus === 'lost-on-supervisor-exit') {
    return 'evidence-ahead-of-state';
  }
  if (state === 'job-created' && evidence.jobHandleStatus !== 'owned-open') return 'evidence-state-incomplete';
  if (state === 'worker-launched' && evidence.jobHandleStatus !== 'owned-open') return 'evidence-state-incomplete';
  if (state === 'stdout-reader-active' && evidence.stdoutReaderStatus !== 'active') return 'evidence-state-incomplete';
  if (state === 'readers-active' && (evidence.stdoutReaderStatus !== 'active' || evidence.stderrReaderStatus !== 'active')) {
    return 'evidence-state-incomplete';
  }
  if (state === 'accepted' && (evidence.stdoutReaderStatus !== 'active' || evidence.stderrReaderStatus !== 'active')) {
    return 'evidence-state-incomplete';
  }
  return null;
}

function hasSuccessfulEvidence(evidence) {
  return evidence.supervisorDetachedConfirmed && evidence.supervisorAccepted && evidence.jobCreated &&
    evidence.jobNameCollisionChecked && evidence.jobAclRestricted && evidence.jobKillOnJobCloseDisabled &&
    evidence.jobHandleStatus === 'closed-after-zero' && evidence.supervisorOwnedJobBeforeRelease &&
    evidence.workerLaunched && evidence.workerAssigned && evidence.stdoutReaderStarted && evidence.stderrReaderStarted &&
    evidence.gateReleased && evidence.parentExitConfirmed && evidence.parentExitCode === 0 &&
    evidence.parentExitSignal === null && evidence.processTreeExitConfirmed && evidence.activeJobMembers === 0 &&
    evidence.stdoutReaderStatus === 'complete' && evidence.stderrReaderStatus === 'complete' &&
    evidence.shutdownAcknowledged === true && evidence.shutdownTimeoutExpired === false &&
    evidence.terminationFallbackUsed === false && evidence.stdoutLimitExceeded === false &&
    evidence.stderrLimitExceeded === false && evidence.fixtureRunIdMatches && evidence.fixtureMarkerValidated &&
    evidence.fixtureRootIdentityValidated && evidence.nodeModulesJunctionValidated;
}

function makeClassification(valid, status, reason, receipt = null, supervisorExitConfirmed = false) {
  const safeReceipt = receipt ? Object.freeze({
    schemaVersion: receipt.schemaVersion,
    runId: receipt.runId,
    sequence: receipt.sequence,
    status: receipt.status,
    state: receipt.state,
    diagnosticSucceeded: receipt.diagnosticSucceeded,
    failureCode: receipt.failureCode,
    evidence: Object.freeze({ ...receipt.evidence }),
  }) : null;
  const classification = Object.freeze({
    valid,
    receiptStatus: status,
    reason,
    runId: receipt?.runId ?? null,
    state: receipt?.state ?? null,
    supervisorExitConfirmed,
    diagnosticSucceeded: valid && status === 'terminal' && receipt?.diagnosticSucceeded === true && supervisorExitConfirmed,
    cleanupEligible: false,
    safeReceipt,
  });
  CLASSIFIED_RECEIPTS.add(classification);
  return classification;
}

export function classifySupervisorReceipt(input, expectedRunId, supervisorExitConfirmed = false) {
  if (typeof supervisorExitConfirmed !== 'boolean') return makeClassification(false, 'invalid', 'supervisor-exit-evidence-invalid');
  if (!isValidRunId(expectedRunId)) return makeClassification(false, 'invalid', 'expected-run-id-invalid');
  const encoded = encodeReceiptInput(input);
  if (encoded.error) return makeClassification(false, 'invalid', encoded.error);
  let value;
  try { value = JSON.parse(encoded.text); } catch { return makeClassification(false, 'invalid', 'receipt-invalid-json'); }
  if (!exactKeys(value, RECEIPT_KEYS)) return makeClassification(false, 'invalid', 'receipt-invalid-shape');
  if (value.schemaVersion !== SUPERVISOR_PROTOCOL_VERSION || !isValidRunId(value.runId) || value.runId !== expectedRunId) {
    return makeClassification(false, 'invalid', 'receipt-identity-invalid');
  }
  if (!safeInteger(value.sequence, 1_000_000) || !RECEIPT_STATES.has(value.state)) return makeClassification(false, 'invalid', 'receipt-state-invalid');
  const evidenceError = validateEvidence(value.evidence);
  if (evidenceError) return makeClassification(false, 'invalid', evidenceError);
  if (value.status === 'pending') {
    if (!PENDING_STATES.has(value.state) || value.diagnosticSucceeded !== false || !FAILURE_CODES.has(value.failureCode)) {
      return makeClassification(false, 'invalid', 'pending-semantics-invalid');
    }
    const stateError = validateEvidenceForPendingState(value.state, value.evidence);
    if (stateError) return makeClassification(false, 'invalid', stateError);
    return makeClassification(true, 'pending', value.failureCode, value);
  }
  if (value.status !== 'terminal') return makeClassification(false, 'invalid', 'receipt-status-invalid');
  if (value.state === 'terminal-success') {
    if (value.diagnosticSucceeded !== true || value.failureCode !== null || !hasSuccessfulEvidence(value.evidence)) {
      return makeClassification(false, 'invalid', 'success-semantics-invalid');
    }
  } else if (value.state === 'terminal-failure') {
    if (value.diagnosticSucceeded !== false || !FAILURE_CODES.has(value.failureCode)) {
      return makeClassification(false, 'invalid', 'failure-semantics-invalid');
    }
  } else return makeClassification(false, 'invalid', 'terminal-state-invalid');
  return makeClassification(true, 'terminal', value.failureCode, value, supervisorExitConfirmed);
}

export function evaluateFixtureCleanup(classification) {
  const blocked = (reason) => Object.freeze({ eligible: false, reason });
  if (!CLASSIFIED_RECEIPTS.has(classification) || !classification.valid || classification.receiptStatus !== 'terminal') return blocked('receipt-not-terminal');
  if (classification.supervisorExitConfirmed !== true) return blocked('supervisor-exit-unconfirmed');
  const receipt = classification.safeReceipt;
  if (!receipt) return blocked('receipt-evidence-unavailable');
  const { evidence } = receipt;
  if (!evidence.parentExitConfirmed) return blocked('parent-exit-unconfirmed');
  if (evidence.terminationFallbackUsed) return blocked('termination-fallback-used');
  if (!(evidence.jobCreated && evidence.supervisorDetachedConfirmed && evidence.jobNameCollisionChecked && evidence.jobAclRestricted && evidence.jobKillOnJobCloseDisabled && evidence.supervisorOwnedJobBeforeRelease)) return blocked('job-safety-unconfirmed');
  if (evidence.jobHandleStatus !== 'closed-after-zero') return blocked('job-handle-close-unconfirmed');
  if (!evidence.processTreeExitConfirmed || evidence.activeJobMembers !== 0) return blocked('job-members-unconfirmed');
  if (evidence.stdoutReaderStatus !== 'complete' || evidence.stderrReaderStatus !== 'complete') return blocked('stream-completion-unconfirmed');
  if (evidence.shutdownAcknowledged !== true || evidence.shutdownTimeoutExpired !== false) return blocked('shutdown-unconfirmed');
  if (!(evidence.fixtureRunIdMatches && evidence.fixtureMarkerValidated && evidence.fixtureRootIdentityValidated && evidence.nodeModulesJunctionValidated)) {
    return blocked('fixture-ownership-unconfirmed');
  }
  return Object.freeze({ eligible: true, reason: null });
}

export function classifyRecoveryObservation(input, expectedRunId) {
  const pending = (status) => Object.freeze({ status, diagnosticSucceeded: false, cleanupEligible: false });
  if (!isValidRunId(expectedRunId) || !exactKeys(input, OBSERVATION_KEYS)) return pending('recovery-observation-invalid');
  if (!isValidRunId(input.runId) || input.runId !== expectedRunId) return pending('recovery-identity-mismatch');
  if (![ 'alive', 'exited', 'unknown' ].includes(input.supervisorStatus) ||
      ![ 'open', 'not-found', 'denied', 'unknown' ].includes(input.jobStatus)) return pending('recovery-observation-invalid');
  if (input.activeJobMembers !== null && !safeInteger(input.activeJobMembers, 1_000_000)) return pending('recovery-observation-invalid');
  for (const key of ['supervisorDetachedConfirmed', 'jobNameCollisionChecked', 'jobAclRestricted', 'jobKillOnJobCloseDisabled', 'supervisorOwnedJobBeforeRelease', 'shutdownAcknowledged', 'parentExitConfirmed', 'processTreeExitConfirmed', 'fixtureRunIdMatches', 'fixtureMarkerValidated', 'fixtureRootIdentityValidated', 'nodeModulesJunctionValidated']) {
    if (!nullableBoolean(input[key])) return pending('recovery-observation-invalid');
  }
  if (!JOB_HANDLE_STATES.has(input.jobHandleStatus)) return pending('recovery-observation-invalid');
  if (!READER_STATES.has(input.stdoutReaderStatus) || !READER_STATES.has(input.stderrReaderStatus)) return pending('recovery-observation-invalid');
  if (input.supervisorStatus === 'alive') return pending(input.activeJobMembers > 0 ? 'supervisor-and-worker-active' : 'supervisor-still-active');
  if (input.jobStatus === 'open' && input.activeJobMembers > 0) return pending('worker-still-active');
  if (input.supervisorStatus === 'unknown' || input.jobStatus === 'unknown' || input.jobStatus === 'denied' || input.activeJobMembers === null) return pending('recovery-state-unresolved');
  if (input.jobStatus === 'not-found') return pending('job-identity-unverified');
  if (!(input.supervisorDetachedConfirmed && input.jobNameCollisionChecked && input.jobAclRestricted && input.jobKillOnJobCloseDisabled)) return pending('job-safety-unconfirmed');
  if (input.jobHandleStatus !== 'closed-after-zero' && input.jobHandleStatus !== 'lost-on-supervisor-exit') return pending('job-handle-state-unresolved');
  if (input.activeJobMembers === 0 && (input.stdoutReaderStatus !== 'complete' || input.stderrReaderStatus !== 'complete')) return pending('stream-evidence-incomplete');
  if (input.activeJobMembers === 0 && input.shutdownAcknowledged !== true) return pending('shutdown-evidence-incomplete');
  if (input.activeJobMembers === 0 && input.parentExitConfirmed !== true) return pending('parent-exit-unconfirmed');
  if (input.activeJobMembers === 0 && input.processTreeExitConfirmed !== true) return pending('tree-exit-unconfirmed');
  if (!(input.fixtureRunIdMatches && input.fixtureMarkerValidated && input.fixtureRootIdentityValidated && input.nodeModulesJunctionValidated)) return pending('fixture-ownership-unconfirmed');
  return pending('recovery-terminal-candidate');
}

export function createBoundedOutputCapture(limit) {
  if (!safeInteger(limit, 1024 * 1024) || limit === 0) throw new RangeError('invalid-output-limit');
  const storage = Buffer.alloc(limit);
  let retainedBytes = 0;
  let bytesObserved = 0;
  let limitExceeded = false;
  let readerCompleted = false;
  return Object.freeze({
    write(chunk) {
      if (!(chunk instanceof Uint8Array)) throw new TypeError('output-chunk-must-be-bytes');
      const data = chunk;
      const remaining = limit - retainedBytes;
      const keep = Math.min(remaining, data.byteLength);
      if (keep > 0) storage.set(data.subarray(0, keep), retainedBytes);
      retainedBytes += keep;
      bytesObserved = Math.min(Number.MAX_SAFE_INTEGER, bytesObserved + data.byteLength);
      if (keep < data.byteLength) limitExceeded = true;
      return Object.freeze({ drainedBytes: data.byteLength, retainedBytes: keep, discardedBytes: data.byteLength - keep });
    },
    markReaderCompleted() { readerCompleted = true; },
    snapshot() {
      return Object.freeze({
        retainedBytes,
        bytesObserved,
        limitExceeded,
        readerCompleted,
        // The retained bytes are deliberately not included in receipts.
      });
    },
  });
}

export function createPendingReceipt({ runId, sequence, state, failureCode, evidence }) {
  if (!isValidRunId(runId) || !safeInteger(sequence, 1_000_000) || !PENDING_STATES.has(state) ||
      !FAILURE_CODES.has(failureCode) || validateEvidence(evidence)) {
    throw new TypeError('pending-receipt-invalid');
  }
  const receipt = {
    schemaVersion: SUPERVISOR_PROTOCOL_VERSION,
    runId,
    sequence,
    status: 'pending',
    state,
    diagnosticSucceeded: false,
    failureCode,
    evidence,
  };
  const classification = classifySupervisorReceipt(JSON.stringify(receipt), runId);
  if (!classification.valid || classification.receiptStatus !== 'pending') throw new TypeError('pending-receipt-invalid');
  return classification.safeReceipt;
}

