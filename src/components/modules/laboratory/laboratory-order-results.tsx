'use client';

// "Enter results for this order": every test of the order on one screen (hand test note 23).
import { useState, type FormEvent } from 'react';
import { fieldText, labRequest } from './laboratory-api';
import { ActionButton, LabNotice, formErrorText } from './laboratory-shared';

type Row = Record<string, unknown>;
const v = (row: Row, ...keys: string[]) => fieldText(row, ...keys);
type Entry = { value: string; unit: string; comment: string; critical: boolean };

export function EnterOrderResults({ token, orderId, items, onCancel, onSaved }: { token: string; orderId: string; items: Row[]; onCancel: () => void; onSaved: (message: string) => void }) {
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const entryOf = (item: Row): Entry => entries[v(item, 'id')] ?? { value: '', unit: v(item, 'unitSnapshot', 'unit_snapshot'), comment: '', critical: false };
  const set = (item: Row, patch: Partial<Entry>) => setEntries((current) => ({ ...current, [v(item, 'id')]: { ...entryOf(item), ...patch } }));
  const filled = items.filter((item) => entryOf(item).value.trim());

  async function save(event: FormEvent) {
    event.preventDefault(); setError('');
    if (!filled.length) { setError('Type at least one result.'); return; }
    setBusy(true);
    try {
      const { saved } = await labRequest<{ saved: { testName: string; critical: boolean; alerted: string[] }[] }>(token, `/api/v1/lab-orders/${encodeURIComponent(orderId)}/results`, {
        method: 'POST', body: JSON.stringify({ items: filled.map((item) => ({ labOrderItemId: v(item, 'id'), value: entryOf(item).value.trim(), unit: entryOf(item).unit.trim() || null, comment: entryOf(item).comment.trim() || null, critical: entryOf(item).critical })) }),
      });
      const critical = saved.filter((s) => s.critical);
      const alerted = [...new Set(critical.flatMap((s) => s.alerted))];
      onSaved(`${saved.length} ${saved.length === 1 ? 'result' : 'results'} saved and released. The doctor sees them marked "Not verified yet".${critical.length ? alerted.length ? ` Critical alert sent to ${alerted.join(', ')}. Also phone them and record the call before verifying.` : ' Nobody could be alerted in the app: phone the doctor now and record the call.' : ''}`);
    } catch (cause) { setError(formErrorText(cause)); setBusy(false); }
  }

  return <form className="lab-inline-form" aria-label="Enter results for this order" onSubmit={(event) => void save(event)}>
    <h3 className="lab-subheading">Enter results for this order</h3>
    <p className="lab-muted">Type the result of each test, then save once. Leave a test empty if its result is not ready.</p>
    {error && <LabNotice>{error}</LabNotice>}
    <div className="lab-enter-list">{items.map((item) => {
      const name = v(item, 'testNameSnapshot', 'test_name_snapshot') || 'Test'; const entry = entryOf(item);
      return <fieldset key={v(item, 'id')} className="lab-enter-row">
        <legend>{name}{v(item, 'referenceRangeSnapshot', 'reference_range_snapshot') && <small> Normal: {v(item, 'referenceRangeSnapshot', 'reference_range_snapshot')}</small>}</legend>
        <label className="lab-field"><span>Result</span><input value={entry.value} maxLength={2000} aria-label={`Result of ${name}`} onChange={(event) => set(item, { value: event.target.value })} placeholder="e.g. 13.5 or Positive" /></label>
        <label className="lab-field"><span>Unit</span><input value={entry.unit} maxLength={100} aria-label={`Unit of ${name}`} onChange={(event) => set(item, { unit: event.target.value })} /></label>
        <label className="lab-field"><span>Comment (optional)</span><input value={entry.comment} maxLength={2000} aria-label={`Comment on ${name}`} onChange={(event) => set(item, { comment: event.target.value })} /></label>
        <label className="lab-checkbox"><input type="checkbox" checked={entry.critical} aria-label={`${name} is critical`} onChange={(event) => set(item, { critical: event.target.checked })} /> Critical: alert the doctor now</label>
      </fieldset>;
    })}</div>
    <div className="lab-dialog-actions"><ActionButton onClick={onCancel} disabled={busy}>Cancel</ActionButton><ActionButton type="submit" variant="primary" disabled={busy || !filled.length}>{busy ? 'Saving…' : `Save and release ${filled.length || ''} ${filled.length === 1 ? 'result' : 'results'}`.replace(/\s+/g, ' ')}</ActionButton></div>
  </form>;
}
