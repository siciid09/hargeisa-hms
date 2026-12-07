// Medical Gas input rules (backlog 2026-11-21 item 10: "validation that rejects junk input").
// Pure functions used by the API (authoritative) and the page (early feedback).
//
// - Codes: letters, digits, dot, dash, underscore; 2-40 characters; stored in capitals.
// - Names: at least 3 characters with 2 letters, no long runs of one character, no keyboard mash
//   of consonants only when the word is long (e.g. "sgfsdfgh"); short abbreviations like "AGSS"
//   or "MGPS" are allowed.
// - Inspection checklists are structured (no free JSON): each check has a label and a kind
//   (number with unit and optional limits, yes/no, or short text).
// - Observed values must match the checklist: numbers for number checks (within limits when
//   given), yes/no for yes/no checks; required checks must be answered before finalizing.

export class GasValidationError extends Error {}

const CODE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/;

export function checkCode(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!CODE.test(text)) throw new GasValidationError(`${label} must be 2-40 letters or digits (dot, dash or underscore allowed), for example O2-MAIN.`);
  return text.toUpperCase();
}

export function checkOptionalCode(value: unknown, label: string): string | null {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return null;
  return checkCode(value, label);
}

/** True for text that looks like a real name rather than random typing. */
export function looksLikeName(value: string): boolean {
  const text = value.trim();
  if (text.length < 3) return false;
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length < 2) return false;
  if (/(.)\1{3,}/u.test(text)) return false; // "aaaa", "1111"
  // Long words made only of consonants are keyboard mash ("sgfsdfgh"); short ones may be abbreviations.
  for (const word of text.split(/[\s/,()-]+/)) {
    if (word.length >= 6 && /^[b-df-hj-np-tv-z]+$/i.test(word)) return false;
  }
  return true;
}

export function checkName(value: unknown, label: string, max = 200): string {
  const text = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (text.length > max) throw new GasValidationError(`${label} must be at most ${max} characters.`);
  if (!looksLikeName(text)) throw new GasValidationError(`${label} must be a real name of at least 3 characters (for example "Theatre oxygen pipeline").`);
  return text;
}

/** Note 146: a code made only of consonants ("SGSD") and a version without a number or real words ("sdgd") are refused. */
export function checkChecklistCode(value: unknown): string {
  const code = checkCode(value, 'Checklist code');
  const letters = code.replace(/[^A-Z]/g, '');
  if (!/[0-9]/.test(code) && letters.length >= 4 && !/[AEIOUY]/.test(letters)) throw new GasValidationError('Checklist code: use a short code that means something, for example O2-WEEKLY.');
  return code;
}
export function checkProcedureVersion(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length < 1 || text.length > 80) throw new GasValidationError('Version of your procedure: 1 to 80 characters, for example 2026 v1.');
  if (!/[0-9]/.test(text) && !looksLikeName(text)) throw new GasValidationError('Version of your procedure: write a number or words, for example 2026 v1.');
  if (!/[0-9]/.test(text) && !/[aeiouy]/i.test(text)) throw new GasValidationError('Version of your procedure: write a number or words, for example 2026 v1.');
  return text;
}

export function checkDescription(value: unknown, label: string, max = 4000): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length < 5 || text.length > max) throw new GasValidationError(`${label} must describe what happened in 5 to ${max} characters.`);
  if (!looksLikeName(text)) throw new GasValidationError(`${label} must be written in words.`);
  return text;
}

// ---- inspection checklists -------------------------------------------------------------
export type CheckKind = 'number' | 'yes_no' | 'text';
export type Check = { key: string; label: string; kind: CheckKind; unit?: string | null; min?: number | null; max?: number | null; required: boolean };
export type Checklist = { checks: Check[] };

const keyFromLabel = (label: string) => label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'check';

/** Validates and normalises a checklist (template configuration). At least one check. */
export function checkChecklist(raw: unknown): Checklist {
  const checks = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { checks?: unknown }).checks : undefined;
  if (!Array.isArray(checks) || checks.length === 0) throw new GasValidationError('Add at least one check to the checklist.');
  if (checks.length > 40) throw new GasValidationError('A checklist can have at most 40 checks.');
  const seen = new Set<string>();
  return {
    checks: checks.map((item, index) => {
      const entry = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const label = checkName(entry.label, `Check ${index + 1} name`, 120);
      const kind = entry.kind;
      if (kind !== 'number' && kind !== 'yes_no' && kind !== 'text') throw new GasValidationError(`Check "${label}": choose number, yes/no or text.`);
      let key = typeof entry.key === 'string' && /^[a-z0-9_]{1,40}$/.test(entry.key) ? entry.key : keyFromLabel(label);
      while (seen.has(key)) key = `${key}_${index + 1}`;
      seen.add(key);
      const check: Check = { key, label, kind, required: entry.required !== false };
      if (kind === 'number') {
        const unit = typeof entry.unit === 'string' ? entry.unit.trim() : '';
        if (!unit || unit.length > 20) throw new GasValidationError(`Check "${label}": give the unit, for example kPa, bar, % or L/min.`);
        const limit = (value: unknown, which: string) => {
          if (value === undefined || value === null || value === '') return null;
          const n = typeof value === 'number' ? value : Number(value);
          if (!Number.isFinite(n)) throw new GasValidationError(`Check "${label}": the ${which} limit must be a number.`);
          return n;
        };
        check.unit = unit; check.min = limit(entry.min, 'lowest'); check.max = limit(entry.max, 'highest');
        if (check.min !== null && check.max !== null && check.min! > check.max!) throw new GasValidationError(`Check "${label}": the lowest limit is above the highest limit.`);
      }
      return check;
    }),
  };
}

/** Validates recorded values against the checklist; without a checklist, short label/value pairs. */
export function checkObservedValues(raw: unknown, checklist: Checklist | null, options: { final?: boolean } = {}): Record<string, unknown> {
  if (raw === undefined || raw === null) raw = {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new GasValidationError('Recorded values must be a list of readings.');
  const values = raw as Record<string, unknown>;
  if (!checklist) {
    const entries = Object.entries(values);
    if (entries.length > 40) throw new GasValidationError('Record at most 40 readings.');
    for (const [label, value] of entries) {
      if (!looksLikeName(label)) throw new GasValidationError(`"${label}" is not a reading name.`);
      if (!['string', 'number', 'boolean'].includes(typeof value) || (typeof value === 'string' && value.length > 200)) throw new GasValidationError(`The value for "${label}" must be a short number, yes/no or text.`);
      if (typeof value === 'number' && !Number.isFinite(value)) throw new GasValidationError(`The value for "${label}" is not a number.`);
    }
    return values;
  }
  const known = new Map(checklist.checks.map((check) => [check.key, check]));
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    const check = known.get(key);
    if (!check) throw new GasValidationError(`"${key}" is not on this checklist.`);
    if (value === null || value === '') continue;
    if (check.kind === 'number') {
      const n = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(n)) throw new GasValidationError(`${check.label}: enter a number in ${check.unit}.`);
      out[key] = n;
    } else if (check.kind === 'yes_no') {
      if (typeof value !== 'boolean') throw new GasValidationError(`${check.label}: answer yes or no.`);
      out[key] = value;
    } else {
      if (typeof value !== 'string' || value.trim().length > 200) throw new GasValidationError(`${check.label}: enter a short text (up to 200 characters).`);
      out[key] = value.trim();
    }
  }
  if (options.final) {
    const missing = checklist.checks.filter((check) => check.required && out[check.key] === undefined).map((check) => check.label);
    if (missing.length) throw new GasValidationError(`Answer every required check before finalizing: ${missing.join(', ')}.`);
  }
  return out;
}

/** Readings outside the checklist limits (for the reviewer; HMS never decides pass/fail). */
export function outOfRange(values: Record<string, unknown>, checklist: Checklist | null): string[] {
  if (!checklist) return [];
  return checklist.checks.filter((check) => check.kind === 'number' && typeof values[check.key] === 'number' && (
    (check.min !== null && check.min !== undefined && (values[check.key] as number) < check.min) ||
    (check.max !== null && check.max !== undefined && (values[check.key] as number) > check.max)
  )).map((check) => `${check.label}: ${values[check.key]} ${check.unit}`);
}

export function asChecklist(configuration: unknown): Checklist | null {
  const checks = configuration && typeof configuration === 'object' ? (configuration as { checks?: unknown }).checks : undefined;
  return Array.isArray(checks) && checks.length ? configuration as Checklist : null;
}
