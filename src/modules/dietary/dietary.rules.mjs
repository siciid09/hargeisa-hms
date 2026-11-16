export function isDietaryServiceTransitionAllowed(from, to) {
  const transitions = {
    due: ['prepared', 'held', 'not_served', 'corrected'],
    prepared: ['dispatched', 'held', 'not_served', 'refused', 'absent', 'corrected'],
    dispatched: ['delivered', 'held', 'refused', 'absent', 'corrected'],
    held: ['due', 'prepared', 'dispatched', 'not_served', 'corrected'],
    delivered: ['corrected'],
    not_served: ['corrected'],
    refused: ['corrected'],
    absent: ['corrected'],
  };
  return transitions[from]?.includes(to) ?? false;
}

export function isDietaryReviewCurrent(review, allergyFingerprint, orderVersionId) {
  return review?.result === 'clarified'
    && review?.allergy_fingerprint === allergyFingerprint
    && review?.order_version_id === orderVersionId;
}

export function isAdultAtDate(dateOfBirth, minimumYears, onDate = new Date()) {
  if (!dateOfBirth || !Number.isInteger(minimumYears) || minimumYears < 1) return false;
  const birth = new Date(`${dateOfBirth}T00:00:00.000Z`);
  if (Number.isNaN(birth.valueOf())) return false;
  const cutoff = new Date(Date.UTC(onDate.getUTCFullYear() - minimumYears, onDate.getUTCMonth(), onDate.getUTCDate()));
  return birth <= cutoff;
}

export function canonicalRequestJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalRequestJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalRequestJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
