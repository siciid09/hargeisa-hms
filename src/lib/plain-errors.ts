// Plain words for form errors (hand test note 97). Zod's own messages ("Invalid input: expected number,
// received null", "Too small: expected string to have >=2 characters") must never reach staff. This error
// map is used for every schema that has no message of its own; a message written on the schema still wins.
// Loaded once by lib/response.ts, which every API route uses.
import { z } from 'zod';

const LABELS: Record<string, string> = {
  birthWeightG: 'the weight in grams', apgar1: 'the Apgar score at 1 minute', apgar5: 'the Apgar score at 5 minutes',
  estimatedBloodLossMl: 'the estimated blood loss in ml', maternalCondition: "the mother's condition", deliveryAt: 'the delivery time',
  sexAtBirth: 'the sex', dateOfBirth: 'the date of birth', patientId: 'the patient', encounterId: 'the visit', facilityId: 'the facility',
  departmentId: 'the department', staffId: 'the staff member', scheduledStart: 'the start time', scheduledEnd: 'the end time',
};

/** "newborns.1.birthWeightG" -> "Baby 2: the weight in grams"; "maternalCondition" -> "the mother's condition". */
export function fieldLabel(path: readonly PropertyKey[] | undefined): string {
  if (!path?.length) return 'this box';
  const parts = [...path];
  const last = [...parts].reverse().find((p) => typeof p === 'string') as string | undefined;
  const index = parts.findIndex((p) => typeof p === 'number');
  const base = last ? LABELS[last] ?? `the ${last.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/\b(id|ids)\b/i, '').trim().toLowerCase()}` : 'this box';
  if (index > 0 && typeof parts[index - 1] === 'string') {
    const group = String(parts[index - 1]);
    const item = group === 'newborns' ? 'Baby' : group.replace(/s$/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
    return `${item.charAt(0).toUpperCase()}${item.slice(1)} ${Number(parts[index]) + 1}: ${base}`;
  }
  return base;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type Issue = { code?: string; path?: readonly PropertyKey[]; input?: unknown; expected?: string; origin?: string; minimum?: number | bigint; maximum?: number | bigint; format?: string; keys?: string[] };

export function plainMessage(issue: Issue): string | undefined {
  const label = fieldLabel(issue.path);
  const prefixed = label.includes(':');
  const say = (verb: string) => (prefixed ? `${label.split(':')[0]}: ${verb} ${label.split(': ')[1]}.` : `${verb} ${label}.`);
  switch (issue.code) {
    case 'invalid_type':
      if (issue.input === undefined || issue.input === null || issue.input === '') return say(issue.expected === 'boolean' ? 'Choose' : 'Enter');
      if (issue.expected === 'number' || issue.expected === 'int') return `${cap(label)} must be a number.`;
      if (issue.expected === 'boolean') return `Choose yes or no for ${label}.`;
      return `${cap(label)} is not filled in correctly.`;
    case 'too_small':
      if (issue.origin === 'string') return Number(issue.minimum) <= 1 ? say('Enter') : `${cap(label)} needs at least ${issue.minimum} characters.`;
      if (issue.origin === 'array' || issue.origin === 'set') return `Add at least ${issue.minimum} for ${label}.`;
      return `${cap(label)} must be ${issue.minimum} or more.`;
    case 'too_big':
      if (issue.origin === 'string') return `${cap(label)} is too long: at most ${issue.maximum} characters.`;
      if (issue.origin === 'array' || issue.origin === 'set') return `${cap(label)}: at most ${issue.maximum}.`;
      return `${cap(label)} must be ${issue.maximum} or less.`;
    case 'invalid_format':
      if (issue.format === 'email') return 'Enter a valid email address.';
      if (issue.format === 'uuid' || issue.format === 'guid') return say('Choose');
      if (issue.format === 'datetime' || issue.format === 'date' || issue.format === 'time') return `Enter a valid date and time for ${label}.`;
      return `${cap(label)} is not in the right format.`;
    case 'invalid_value': return say('Choose');
    case 'unrecognized_keys': return `The form sent something the HMS does not accept (${(issue.keys ?? []).join(', ')}). Reload the page and try again.`;
    case 'not_multiple_of': return `${cap(label)} must be a whole number.`;
    case 'invalid_union': return `${cap(label)} is not filled in correctly.`;
    default: return undefined;
  }
}

z.config({ customError: (issue) => plainMessage(issue as Issue) });
