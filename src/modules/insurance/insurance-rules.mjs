const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const amountPattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
const percentPattern = /^(?:0|[1-9]\d{0,2})(?:\.\d{1,2})?$/;

export function pageValues(params) {
  const requestedLimit = Number(params.get('limit') ?? 25);
  const requestedOffset = Number(params.get('offset') ?? 0);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || !Number.isInteger(requestedOffset) || requestedOffset < 0) {
    throw new Error('Pagination limit and offset must be non-negative integers.');
  }
  return {
    limit: Math.min(requestedLimit, 100),
    offset: Math.min(requestedOffset, 100000),
    search: (params.get('search') ?? '').trim().slice(0, 120),
  };
}

export function assertAllowedFields(input, allowed) {
  const blocked = ['organization_id', 'organizationId', 'created_by', 'createdBy', 'updated_by', 'updatedBy', 'checked_by', 'checkedBy', 'actorId', 'createdByUserId'];
  if (Object.keys(input).some((key) => blocked.includes(key))) {
    throw new Error('Organization and actor fields are server controlled.');
  }
  const unexpected = Object.keys(input).filter((key) => !allowed.includes(key));
  if (unexpected.length) throw new Error('Request contains unsupported fields.');
}

export function parseAmount(value, label = 'Amount', optional = false) {
  if ((value === undefined || value === null || value === '') && optional) return null;
  if (typeof value !== 'string' || !amountPattern.test(value)) {
    throw new Error(`${label} must be a decimal string with at most two fractional digits.`);
  }
  const [whole, fraction = ''] = value.split('.');
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

export function parsePercent(value, label = 'Percentage', optional = false) {
  if ((value === undefined || value === null || value === '') && optional) return null;
  if ((typeof value !== 'string' && typeof value !== 'number') || !percentPattern.test(String(value))) {
    throw new Error(`${label} must be between 0 and 100 with at most two fractional digits.`);
  }
  const normalized = String(value);
  const [whole, fraction = ''] = normalized.split('.');
  const basisPoints = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (basisPoints > 10000n) throw new Error(`${label} must not exceed 100.`);
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

export function parseIsoDate(value, label, optional = false) {
  if ((value === undefined || value === null || value === '') && optional) return null;
  if (typeof value !== 'string' || !datePattern.test(value)) throw new Error(`${label} must be a YYYY-MM-DD date.`);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) throw new Error(`${label} is not a valid calendar date.`);
  return value;
}

export function effectivePolicyStatus(status, effectiveFrom, effectiveTo, today) {
  if (status === 'cancelled' || status === 'inactive') return status;
  if (effectiveTo && effectiveTo < today) return 'expired';
  if (effectiveFrom && effectiveFrom > today) return 'pending';
  return status;
}

const claimTransitions = {
  submit: { draft: 'submitted' },
  accept: { submitted: 'accepted' },
  approve: { submitted: 'approved', accepted: 'approved' },
  reject: { submitted: 'rejected', accepted: 'rejected' },
  cancel: { draft: 'cancelled' },
};

export function claimTransition(status, action) {
  const next = claimTransitions[action]?.[status];
  if (!next) throw new Error(`Claim cannot ${action} from ${status}.`);
  return next;
}
