'use client';

// FIX-LIST 3 (owner 2026-12-07): the blood bank rules in plain words instead of "Configuration JSON".
// Each of the 7 rules shows what is set, whether it is approved, a plain form to change it, and Approve,
// which needs a reason (kept with the approval). Changing an approved rule makes it "waiting for approval" again.
import { useState, type FormEvent } from 'react';

type Row = Record<string, unknown>;
/** Returns an error message, or the saved record. */
export type PolicyPost = (path: string, body: Record<string, unknown>, label: string) => Promise<{ error: string | null; data?: Row }>;

/** Common screening tests offered as tick boxes; any other test code can be added. */
export const COMMON_SCREENING_TESTS = ['HIV', 'HBsAg', 'HCV', 'Syphilis', 'Malaria', 'HTLV'];
export const SCREENING_RESULTS = ['Non-reactive', 'Negative', 'Reactive', 'Positive', 'Indeterminate'];

type BoolField = { key: string; label: string; suggested: boolean };
type RuleDef = { key: string; title: string; help: string; bools?: BoolField[] };
const RULES: RuleDef[] = [
  { key: 'donation_screening', title: 'Donor screening tests', help: 'The tests every donation needs before it can be qualified, and which results allow it.' },
  { key: 'expiry', title: 'Expiry warning', help: 'How many hours before expiry a unit is shown as expiring soon.' },
  { key: 'emergency_issue', title: 'Emergency issue (uncrossmatched blood)', help: 'Whether blood may be issued in an emergency before crossmatch.', bools: [
    { key: 'enabled', label: 'Emergency issue is allowed', suggested: true },
    { key: 'requireAuthorizationReference', label: 'An authorization reference is required', suggested: true }] },
  { key: 'identity_verification', title: 'Patient identity check at the bedside', help: 'Who checks the patient and the unit before transfusion.', bools: [
    { key: 'requireDistinctVerifiers', label: 'Two different staff must check', suggested: true }] },
  { key: 'request_approval', title: 'Who approves blood requests', help: 'Whether the person who asked may also approve.', bools: [
    { key: 'requireDifferentApprover', label: 'The approver must be a different person', suggested: true }] },
  { key: 'crossmatch', title: 'Crossmatch rules', help: 'What a crossmatch needs before a unit is issued.', bools: [
    { key: 'requireCompatibleResult', label: 'A compatible result is required', suggested: true },
    { key: 'requireValidUntil', label: 'The crossmatch must have a valid-until time', suggested: true }] },
  { key: 'donor_eligibility', title: 'Donor eligibility rules', help: 'Reasons needed when a donor is not accepted.', bools: [
    { key: 'requireReasonForDeferral', label: 'A reason is required to defer a donor', suggested: true },
    { key: 'requireReasonForIneligibility', label: 'A reason is required to mark a donor ineligible', suggested: true },
    { key: 'allowReassessment', label: 'A deferred donor may be assessed again', suggested: true }] },
];

const box = 'rounded-xl border border-slate-200 bg-white p-4 shadow-sm';
const btn = 'inline-flex min-h-10 items-center justify-center rounded-lg px-4 text-sm font-bold btn-tone';
const list = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

function summary(rule: RuleDef, c: Row | null): string {
  if (!c) return 'Not set yet (starting values are used).';
  if (rule.key === 'donation_screening') {
    const tests = list(c.requiredTestCodes); const ok = list(c.qualifyingInterpretations);
    return tests.length ? `Tests: ${tests.join(', ')}. Accepted results: ${ok.join(', ') || 'none chosen'}.` : 'No tests chosen.';
  }
  if (rule.key === 'expiry') return c.warningWindowHours ? `Warn ${String(c.warningWindowHours)} hours before expiry.` : 'No warning time set.';
  return (rule.bools ?? []).map((b) => `${b.label}: ${c[b.key] === true ? 'yes' : c[b.key] === false ? 'no' : 'not set'}`).join('. ') + '.';
}

export function BloodPolicyPanel({ rows, canManage, post }: { rows: Row[]; canManage: boolean; post: PolicyPost }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [approving, setApproving] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const stored = (key: string) => rows.find((r) => r.policyKey === key) ?? null;
  // The list reloads a moment after a save; until then use the version the save returned (Day 3 test:
  // Approve right after Save was refused as "stale").
  const [saved, setSaved] = useState<Record<string, number>>({});
  const versionOf = (key: string) => Math.max(Number(stored(key)?.version ?? 0), saved[key] ?? 0);

  async function run(path: string, body: Record<string, unknown>, label: string) {
    setBusy(true); setError('');
    const { error: problem, data } = await post(path, body, label);
    setBusy(false);
    if (problem) { setError(/stale version|version/i.test(problem) ? 'This rule was changed a moment ago. Check it and press Approve again.' : problem); return false; }
    if (data && typeof data.policyKey === 'string' && data.version !== undefined) setSaved((s) => ({ ...s, [String(data.policyKey)]: Number(data.version) }));
    setEditing(null); setApproving(null); return true;
  }

  function saveRule(event: FormEvent<HTMLFormElement>, rule: RuleDef) {
    event.preventDefault();
    const f = new FormData(event.currentTarget); const row = stored(rule.key);
    let configuration: Record<string, unknown>;
    if (rule.key === 'donation_screening') {
      const extra = String(f.get('otherTests') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      const tests = [...new Set([...f.getAll('tests').map(String), ...extra])];
      const ok = f.getAll('results').map(String);
      if (!tests.length) { setError('Tick at least one screening test.'); return; }
      if (!ok.length) { setError('Tick the results that allow a donation (for example Non-reactive).'); return; }
      configuration = { requiredTestCodes: tests, qualifyingInterpretations: ok };
    } else if (rule.key === 'expiry') {
      const hours = Number(f.get('hours'));
      if (!Number.isInteger(hours) || hours < 1 || hours > 8760) { setError('Write the warning time in whole hours, from 1 to 8760.'); return; }
      configuration = { warningWindowHours: hours };
    } else {
      configuration = Object.fromEntries((rule.bools ?? []).map((b) => [b.key, f.get(b.key) === 'yes']));
    }
    void run('policies', { policyKey: rule.key, configuration, ...(row || saved[rule.key] ? { expectedVersion: versionOf(rule.key) } : {}) }, `${rule.title} saved. It needs approval again.`);
  }

  function approve(event: FormEvent<HTMLFormElement>, rule: RuleDef) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    if (reason.length < 3) { setError('Write why the rule is approved (at least 3 characters).'); return; }
    void run('policies/approve', { policyKey: rule.key, expectedVersion: versionOf(rule.key), reason }, `${rule.title} approved.`);
  }

  return <div className="space-y-3" aria-label="Blood bank rules">
    {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">{error}</p>}
    {RULES.map((rule) => {
      const row = stored(rule.key); const c = (row?.configuration ?? null) as Row | null;
      const approved = row?.validationStatus === 'LOCALLY_APPROVED';
      return <section key={rule.key} className={box} aria-labelledby={`rule-${rule.key}`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h3 id={`rule-${rule.key}`} className="text-base font-bold text-slate-900">{rule.title}</h3><p className="text-sm text-slate-600">{rule.help}</p></div>
          <span className={`rounded-full px-3 py-1 text-sm font-bold ${approved ? 'bg-emerald-700 text-white' : row ? 'bg-amber-200 text-amber-950' : 'bg-slate-200 text-slate-900'}`}>{approved ? 'Approved' : row ? 'Waiting for approval' : 'Not set'}</span>
        </div>
        <p className="mt-2 text-sm text-slate-800">{summary(rule, c)}</p>
        {canManage && editing !== rule.key && approving !== rule.key && <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => { setEditing(rule.key); setApproving(null); setError(''); }} className={`${btn} btn-secondary`}>{row ? 'Change' : 'Set this rule'}</button>
          {row && !approved && <button type="button" disabled={busy} onClick={() => { setApproving(rule.key); setEditing(null); setError(''); }} className={`${btn} btn-confirm`}>Approve</button>}
        </div>}
        {editing === rule.key && <form onSubmit={(e) => saveRule(e, rule)} className="mt-3 space-y-3 rounded-lg bg-slate-50 p-3" aria-label={`Change ${rule.title}`}>
          {rule.key === 'donation_screening' && <>
            <fieldset><legend className="text-sm font-semibold text-slate-900">Tests every donation needs</legend>
              <div className="mt-1 flex flex-wrap gap-3">{[...new Set([...COMMON_SCREENING_TESTS, ...list(c?.requiredTestCodes)])].map((t) => <label key={t} className="flex items-center gap-2 text-base"><input type="checkbox" name="tests" value={t} defaultChecked={c ? list(c.requiredTestCodes).includes(t) : ['HIV', 'HBsAg', 'HCV', 'Syphilis'].includes(t)} className="size-5" />{t}</label>)}</div>
              <label className="mt-2 grid gap-1 text-sm text-slate-700">Other tests (optional, separated by commas)<input name="otherTests" className="min-h-10 rounded-lg border border-slate-300 px-3 text-base" /></label>
            </fieldset>
            <fieldset><legend className="text-sm font-semibold text-slate-900">Results that allow the donation</legend>
              <div className="mt-1 flex flex-wrap gap-3">{SCREENING_RESULTS.map((r) => <label key={r} className="flex items-center gap-2 text-base"><input type="checkbox" name="results" value={r} defaultChecked={c ? list(c.qualifyingInterpretations).includes(r) : ['Non-reactive', 'Negative'].includes(r)} className="size-5" />{r}</label>)}</div>
            </fieldset>
          </>}
          {rule.key === 'expiry' && <label className="grid max-w-xs gap-1 text-sm font-semibold text-slate-900">Warn this many hours before expiry<input name="hours" type="number" min={1} max={8760} defaultValue={String(c?.warningWindowHours ?? 72)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-base" /></label>}
          {(rule.bools ?? []).map((b) => <fieldset key={b.key}><legend className="text-sm font-semibold text-slate-900">{b.label}</legend>
            <div className="mt-1 flex gap-4">{['yes', 'no'].map((v) => <label key={v} className="flex items-center gap-2 text-base"><input type="radio" name={b.key} value={v} defaultChecked={(c?.[b.key] === undefined ? b.suggested : c?.[b.key] === true) === (v === 'yes')} className="size-5" />{v === 'yes' ? 'Yes' : 'No'}</label>)}</div>
          </fieldset>)}
          <div className="flex gap-2"><button disabled={busy} className={`${btn} btn-confirm`}>Save rule</button><button type="button" onClick={() => { setEditing(null); setError(''); }} className={`${btn} btn-secondary`}>Go back</button></div>
        </form>}
        {approving === rule.key && <form onSubmit={(e) => approve(e, rule)} className="mt-3 space-y-2 rounded-lg bg-emerald-50 p-3" aria-label={`Approve ${rule.title}`}>
          <p className="text-sm text-slate-800">You approve: {summary(rule, c)}</p>
          <label className="grid gap-1 text-sm font-semibold text-slate-900">Reason (kept with the approval)<textarea name="reason" rows={2} maxLength={1000} className="rounded-lg border border-slate-300 px-3 py-2 text-base" /></label>
          <div className="flex gap-2"><button disabled={busy} className={`${btn} btn-confirm`}>Approve rule</button><button type="button" onClick={() => { setApproving(null); setError(''); }} className={`${btn} btn-secondary`}>Go back</button></div>
        </form>}
      </section>;
    })}
  </div>;
}
