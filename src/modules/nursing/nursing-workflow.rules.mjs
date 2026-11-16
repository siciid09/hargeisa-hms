export const nursingTaskTransitions = Object.freeze({
  pending: Object.freeze(['in_progress', 'cancelled']),
  in_progress: Object.freeze(['completed', 'cancelled']),
  completed: Object.freeze([]),
  cancelled: Object.freeze([]),
});

export function canTransitionNursingTask(from, to) {
  return nursingTaskTransitions[from]?.includes(to) ?? false;
}

export function isValidFluidEntry(flowType, category, amount) {
  if (!Number.isFinite(amount) || amount < 0) return false;
  if (flowType === 'intake') return ['oral', 'iv', 'enteral', 'other'].includes(category);
  if (flowType === 'output') return ['urine', 'drain', 'other'].includes(category);
  return false;
}

export function clampNursingPage(limit, offset) {
  const parsedLimit = Number(limit);
  const parsedOffset = Number(offset);
  return {
    limit: Number.isInteger(parsedLimit) ? Math.max(1, Math.min(100, parsedLimit)) : 50,
    offset: Number.isInteger(parsedOffset) ? Math.max(0, parsedOffset) : 0,
  };
}
