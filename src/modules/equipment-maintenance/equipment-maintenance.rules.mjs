export const EQUIPMENT_STATES = Object.freeze([
  'legacy_review', 'registered', 'commissioning', 'in_service', 'out_of_service',
  'under_maintenance', 'return_review', 'decommissioned', 'disposed',
]);

export const WORK_ORDER_STATES = Object.freeze([
  'legacy_review', 'reported', 'triaged', 'authorized', 'scheduled', 'in_progress',
  'work_completed', 'returned_for_rework', 'verified', 'closed', 'rejected', 'cancelled', 'work_aborted',
]);

const assetTransitions = Object.freeze({
  reconcile: { from: ['legacy_review'], to: ['registered', 'commissioning', 'out_of_service'], reason: true },
  begin_commissioning: { from: ['registered'], to: ['commissioning'] },
  activate: { from: ['commissioning'], to: ['in_service'], evidence: true },
  mark_out_of_service: { from: ['registered', 'commissioning', 'in_service'], to: ['out_of_service'], reason: true },
  return_to_service: { from: ['return_review'], to: ['in_service'], evidence: true },
  decommission: { from: ['registered', 'commissioning', 'in_service', 'out_of_service', 'under_maintenance', 'return_review'], to: ['decommissioned'], reason: true },
  dispose: { from: ['decommissioned'], to: ['disposed'], reason: true },
});

const workOrderTransitions = Object.freeze({
  triage: { from: ['reported'], to: 'triaged', permission: 'asset_maintenance.update' },
  authorize: { from: ['triaged'], to: 'authorized', permission: 'asset_maintenance.authorize', reason: true },
  schedule: { from: ['authorized'], to: 'scheduled', permission: 'asset_maintenance.update' },
  start: { from: ['authorized', 'scheduled'], to: 'in_progress', permission: 'asset_maintenance.update' },
  complete: { from: ['in_progress'], to: 'work_completed', permission: 'asset_maintenance.update', work: true },
  verify: { from: ['work_completed'], to: 'verified', permission: 'asset_maintenance.verify', evidence: true },
  rework: { from: ['returned_for_rework'], to: 'in_progress', permission: 'asset_maintenance.update', reason: true },
  close: { from: ['verified'], to: 'closed', permission: 'asset_maintenance.verify' },
  reject: { from: ['reported', 'triaged'], to: 'rejected', permission: 'asset_maintenance.authorize', reason: true },
  cancel: { from: ['reported', 'triaged', 'authorized', 'scheduled'], to: 'cancelled', permission: 'asset_maintenance.update', reason: true },
  abort: { from: ['in_progress'], to: 'work_aborted', permission: 'asset_maintenance.update', reason: true },
});

const assignableWorkOrderStates = Object.freeze(['reported', 'triaged', 'authorized', 'scheduled', 'returned_for_rework']);

export function isAssignableWorkOrder(status) {
  return assignableWorkOrderStates.includes(status);
}

export function resolveAssetTransition(current, action, input = {}) {
  const transition = assetTransitions[action];
  if (!transition) throw new Error('UNKNOWN_EQUIPMENT_ACTION');
  if (!transition.from.includes(current)) throw new Error('INVALID_EQUIPMENT_TRANSITION');
  if (transition.reason && !String(input.reason ?? '').trim()) throw new Error('EQUIPMENT_REASON_REQUIRED');
  if (transition.evidence && !String(input.evidence ?? '').trim()) throw new Error('EQUIPMENT_EVIDENCE_REQUIRED');
  if (action === 'reconcile' && !transition.to.includes(input.targetStatus)) throw new Error('INVALID_RECONCILIATION_TARGET');
  if (action === 'return_to_service' && !input.hasVerifiedWork) throw new Error('VERIFIED_WORK_REQUIRED');
  return action === 'reconcile' ? input.targetStatus : transition.to[0];
}

export function resolveWorkOrderTransition(current, action, input = {}) {
  const transition = workOrderTransitions[action];
  if (!transition) throw new Error('UNKNOWN_WORK_ORDER_ACTION');
  if (!transition.from.includes(current)) throw new Error('INVALID_WORK_ORDER_TRANSITION');
  if (transition.reason && !String(input.reason ?? '').trim()) throw new Error('WORK_ORDER_REASON_REQUIRED');
  if (transition.evidence && !String(input.evidence ?? '').trim()) throw new Error('VERIFICATION_EVIDENCE_REQUIRED');
  if (transition.work && !String(input.workPerformed ?? '').trim()) throw new Error('WORK_PERFORMED_REQUIRED');
  if (action === 'verify') {
    if (!['verified', 'returned_for_rework'].includes(input.decision)) throw new Error('VERIFICATION_DECISION_REQUIRED');
    if (input.decision === 'returned_for_rework' && !String(input.reason ?? '').trim()) throw new Error('VERIFICATION_REASON_REQUIRED');
    return { status: input.decision, permission: transition.permission, decision: input.decision };
  }
  return { status: transition.to, permission: transition.permission };
}

export function isTerminalWorkOrder(status) {
  return ['closed', 'rejected', 'cancelled', 'work_aborted'].includes(status);
}

export function stableRequestHash(value) {
  const normalize = (item) => {
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === 'object') {
      return Object.fromEntries(Object.keys(item).sort().map((key) => [key, normalize(item[key])]));
    }
    return item;
  };
  return JSON.stringify(normalize(value));
}
