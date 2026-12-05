'use client';

import { useState } from 'react';
import { catalogProblem } from '@/lib/lab-catalog-rules';
import { SPECIMEN_TYPES } from '@/lib/specimen-types';
import { LAB_PAGE_SIZE, fieldText, labRequest, queryPath, useDebouncedValue, useLabPage } from './laboratory-api';
import { ActionButton, LabEmpty, LabLoading, LabNotice, LabPagination, LaboratoryDialog, SectionHeading, SelectField, StatusPill, formErrorText } from './laboratory-shared';

type Row = Record<string, unknown>;
const v = (row: Row, ...keys: string[]) => fieldText(row, ...keys);
type Props = { token: string; permissions: Set<string> };
type CatalogForm = { code: string; name: string; category: string; specimenType: string; unit: string; referenceRangeText: string; turnaroundMinutes: string; active: boolean; sensitive: boolean };
/** Owner decision 2026-12-05: these results are given in person, never in the patient app. A new test whose
 *  name looks like one is ticked to start with; the lab head decides. */
const SENSITIVE_HINT = /hiv|hepatitis|hbs|hcv|biops|histo|cytolog|pap smear|cancer|tumou?r|psa|pregnan|hcg|syphil|vdrl|rpr/i;
const isSensitive = (row: Row | null) => Boolean(row && (row.metadata as Record<string, unknown> | null)?.patientAppSensitive === true);
const blank: CatalogForm = { code: '', name: '', category: '', specimenType: '', unit: '', referenceRangeText: '', turnaroundMinutes: '', active: true, sensitive: false };
// M9: the price shown is the Billing price (read-only); Billing → Pricing sets it.
const billingPrice = (p: unknown) => typeof p === 'number' ? `US$ ${p.toFixed(2)}` : 'No price';

export function LaboratoryCatalog({ token, permissions }: Props) {
  const [page, setPage] = useState(1);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [category, setCategory] = useState('');
  const [active, setActive] = useState('true');
  const nameQuery = useDebouncedValue(name.trim());
  const codeQuery = useDebouncedValue(code.trim());
  const categoryQuery = useDebouncedValue(category.trim());
  const [editing, setEditing] = useState<Row | null>(null);
  const [dialog, setDialog] = useState<'create' | 'edit' | 'detail' | 'delete' | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const params = new URLSearchParams({ limit: String(LAB_PAGE_SIZE), offset: String((page - 1) * LAB_PAGE_SIZE) });
  if (nameQuery) params.set('name', nameQuery);
  if (codeQuery) params.set('code', codeQuery);
  if (categoryQuery) params.set('category', categoryQuery);
  if (active) params.set('active', active);
  const listing = useLabPage<Row>(token, queryPath('/api/v1/lab-test-catalog', params));
  const refresh = () => listing.refresh();

  async function toggleActive(row: Row) {
    const id = v(row, 'id'); const next = !Boolean(row.active);
    setBusy(true); setError(''); setNotice('');
    try {
      await labRequest(token, `/api/v1/lab-test-catalog/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ active: next }) });
      setNotice(`Test ${next ? 'activated' : 'deactivated'}.`); refresh();
    } catch (cause) { setError(formErrorText(cause)); }
    finally { setBusy(false); }
  }

  async function deleteTest() {
    if (!editing) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await labRequest(token, `/api/v1/lab-test-catalog/${encodeURIComponent(v(editing, 'id'))}`, { method: 'DELETE' });
      setDialog(null); setNotice('Catalog test deleted.'); refresh();
    } catch (cause) { setError(formErrorText(cause)); }
    finally { setBusy(false); }
  }

  return <section className="lab-section">
    <SectionHeading title="Test catalog" description="Laboratory tests with their reference ranges and units." action={permissions.has('lab_test_catalog.create') ? <ActionButton variant="primary" onClick={() => { setEditing(null); setDialog('create'); setError(''); }}>Add test</ActionButton> : undefined}/>
    <div className="lab-toolbar lab-catalog-filters">
      <label className="lab-field"><span>Test name</span><input value={name} onChange={(event) => { setName(event.target.value); setPage(1); }} placeholder="Search by name"/></label>
      <label className="lab-field"><span>Code</span><input value={code} onChange={(event) => { setCode(event.target.value); setPage(1); }} placeholder="Search code"/></label>
      <label className="lab-field"><span>Category</span><input value={category} onChange={(event) => { setCategory(event.target.value); setPage(1); }} placeholder="Filter category"/></label>
      <SelectField label="Catalog state" value={active} onChange={(value) => { setActive(value); setPage(1); }} options={[{ value: 'true', label: 'Active tests' }, { value: 'false', label: 'Inactive tests' }, { value: '', label: 'All tests' }]}/>
      <ActionButton onClick={refresh} disabled={listing.loading || busy}>Refresh</ActionButton>
    </div>
    {error && !dialog && <LabNotice>{error}</LabNotice>}{notice && <LabNotice kind="success">{notice}</LabNotice>}{listing.error && <LabNotice>{listing.error}</LabNotice>}
    {listing.loading && listing.items.length === 0 ? <LabLoading label="Loading test catalog"/> : listing.items.length === 0 ? <LabEmpty title="No catalog tests found" detail="Tests matching the selected filters will appear here." action={permissions.has('lab_test_catalog.create') ? <ActionButton variant="primary" onClick={() => { setEditing(null); setDialog('create'); }}>Add a test</ActionButton> : undefined}/> :
      <div className="lab-table-scroll"><table className="lab-table"><caption className="lab-visually-hidden">Laboratory test catalog</caption><thead><tr><th>Code / test</th><th>Category</th><th>Specimen</th><th>Unit / reference range</th><th>Turnaround</th><th>Billing price</th><th>Status</th><th>Actions</th></tr></thead><tbody>{listing.items.map((row) => <tr key={v(row, 'id')}>
        <td><strong>{v(row, 'code')}</strong><small>{v(row, 'name')}</small></td><td>{v(row, 'category') || '—'}</td><td>{v(row, 'specimenType', 'specimen_type') || '—'}</td>
        <td>{v(row, 'unit') || '—'}<small>{v(row, 'referenceRangeText', 'reference_range_text') || 'No reference range'}</small></td><td>{row.turnaroundMinutes ?? row.turnaround_minutes ? `${v(row, 'turnaroundMinutes', 'turnaround_minutes')} min` : '—'}</td><td>{billingPrice(row.price)}</td><td><StatusPill status={row.active === true ? 'active' : 'inactive'}/>{isSensitive(row) && <small>Sensitive: in person only</small>}</td>
        <td className="lab-row-action-group"><ActionButton onClick={() => { setEditing(row); setDialog('detail'); setError(''); }}>View</ActionButton>{permissions.has('lab_test_catalog.update') && <ActionButton onClick={() => { setEditing(row); setDialog('edit'); setError(''); }}>Edit</ActionButton>}{permissions.has('lab_test_catalog.update') && <ActionButton disabled={busy} onClick={() => void toggleActive(row)}>{row.active === true ? 'Deactivate' : 'Activate'}</ActionButton>}{permissions.has('lab_test_catalog.delete') && <ActionButton variant="danger" onClick={() => { setEditing(row); setDialog('delete'); setError(''); }}>Delete</ActionButton>}</td>
      </tr>)}</tbody></table></div>}
    <LabPagination page={page} total={listing.total} loading={listing.loading} onPageChange={setPage}/>
    {(dialog === 'create' || dialog === 'edit') && <CatalogFormDialog row={dialog === 'edit' ? editing : null} busy={busy} error={error} onClose={() => setDialog(null)} onError={setError} onSubmit={async (payload) => {
      setBusy(true); setError('');
      try {
        if (dialog === 'edit' && editing) await labRequest(token, `/api/v1/lab-test-catalog/${encodeURIComponent(v(editing, 'id'))}`, { method: 'PATCH', body: JSON.stringify(payload) });
        else await labRequest(token, '/api/v1/lab-test-catalog', { method: 'POST', body: JSON.stringify(payload) });
        setDialog(null); setNotice(dialog === 'edit' ? 'Test details saved.' : 'Catalog test created.'); refresh();
      } catch (cause) { setError(formErrorText(cause)); }
      finally { setBusy(false); }
    }}/ >}
    {dialog === 'detail' && editing && <LaboratoryDialog title="Test" description="Test details." onClose={() => setDialog(null)}><dl className="lab-detail-grid">{[
      ['Code', v(editing, 'code')], ['Name', v(editing, 'name')], ['Category', v(editing, 'category') || '—'], ['Specimen type', v(editing, 'specimenType', 'specimen_type') || '—'],
      ['Unit', v(editing, 'unit') || '—'], ['Reference range', v(editing, 'referenceRangeText', 'reference_range_text') || '—'], ['Turnaround', rowNumber(editing, 'turnaroundMinutes', 'turnaround_minutes') == null ? '—' : `${rowNumber(editing, 'turnaroundMinutes', 'turnaround_minutes')} minutes`], ['Billing price', `${billingPrice(editing.price)} (set in Billing → Pricing)`], ['State', editing.active === true ? 'Active' : 'Inactive'],
    ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></LaboratoryDialog>}
    {dialog === 'delete' && editing && <LaboratoryDialog title="Delete catalog test?" description="This permanent action may be rejected if the test is referenced by existing orders." onClose={() => setDialog(null)} closeDisabled={busy}><p>Delete <strong>{v(editing, 'code')} · {v(editing, 'name')}</strong> from the catalog?</p>{error && <LabNotice>{error}</LabNotice>}<div className="lab-dialog-actions"><ActionButton onClick={() => setDialog(null)} disabled={busy}>Keep test</ActionButton><ActionButton variant="danger" onClick={() => void deleteTest()} disabled={busy}>{busy ? 'Deleting…' : 'Delete test'}</ActionButton></div></LaboratoryDialog>}
  </section>;
}

function rowNumber(row: Row, ...keys: string[]) { const n = Number(fieldText(row, ...keys)); return Number.isFinite(n) && fieldText(row, ...keys) ? n : null; }

function CatalogFormDialog({ row, busy, error, onClose, onError, onSubmit }: { row: Row | null; busy: boolean; error: string; onClose: () => void; onError: (error: string) => void; onSubmit: (payload: Row) => Promise<void> }) {
  const [form, setForm] = useState<CatalogForm>(() => row ? { code: v(row, 'code'), name: v(row, 'name'), category: v(row, 'category'), specimenType: v(row, 'specimenType', 'specimen_type'), unit: v(row, 'unit'), referenceRangeText: v(row, 'referenceRangeText', 'reference_range_text'), turnaroundMinutes: row.turnaroundMinutes == null && row.turnaround_minutes == null ? '' : String(row.turnaroundMinutes ?? row.turnaround_minutes), active: row.active === true, sensitive: isSensitive(row) } : blank);
  const [sensitiveTouched, setSensitiveTouched] = useState(Boolean(row));
  function change(key: keyof CatalogForm, value: string | boolean) { setForm((current) => ({ ...current, [key]: value, ...(key === 'name' && !sensitiveTouched ? { sensitive: SENSITIVE_HINT.test(String(value)) } : {}) })); if (key === 'sensitive') setSensitiveTouched(true); }
  function submit(event: React.FormEvent) {
    event.preventDefault(); onError('');
    const bad = catalogProblem(form.code, form.name); if (bad) { onError(bad); return; }
    const turnaround = form.turnaroundMinutes.trim() ? Number(form.turnaroundMinutes) : null;
    if (turnaround !== null && (!Number.isInteger(turnaround) || turnaround < 0)) { onError('Turnaround time must be a whole number of minutes, zero or greater.'); return; }
    void onSubmit({ code: form.code.trim(), name: form.name.trim(), category: form.category.trim() || null, specimenType: form.specimenType.trim() || null, unit: form.unit.trim() || null, referenceRangeText: form.referenceRangeText.trim() || null, turnaroundMinutes: turnaround, active: form.active, metadata: { ...((row?.metadata as Record<string, unknown> | null) ?? {}), patientAppSensitive: form.sensitive } });
  }
  return <LaboratoryDialog title={row ? 'Edit catalog test' : 'Create catalog test'} description="Set the clinical test definition and reference values." onClose={onClose} closeDisabled={busy}><form className="lab-form" onSubmit={submit}>
    {error && <LabNotice>{error}</LabNotice>}
    <div className="lab-form-grid"><label className="lab-field"><span>Code <b className="lab-required">*</b></span><input value={form.code} onChange={(event) => change('code', event.target.value)} maxLength={100} required/></label><label className="lab-field"><span>Name <b className="lab-required">*</b></span><input value={form.name} onChange={(event) => change('name', event.target.value)} maxLength={255} required/></label>
      <label className="lab-field"><span>Category</span><input value={form.category} onChange={(event) => change('category', event.target.value)} maxLength={100}/></label><label className="lab-field"><span>Specimen type</span><select value={form.specimenType} onChange={(event) => change('specimenType', event.target.value)}><option value="">Choose…</option>{[...new Set([...SPECIMEN_TYPES, ...(form.specimenType ? [form.specimenType] : [])])].map((t) => <option key={t} value={t}>{t}</option>)}</select></label><label className="lab-field"><span>Unit</span><input value={form.unit} onChange={(event) => change('unit', event.target.value)} maxLength={100}/></label><label className="lab-field"><span>Reference range</span><input value={form.referenceRangeText} onChange={(event) => change('referenceRangeText', event.target.value)} maxLength={500}/></label><label className="lab-field"><span>Turnaround (minutes)</span><input type="number" min="0" step="1" value={form.turnaroundMinutes} onChange={(event) => change('turnaroundMinutes', event.target.value)}/></label><div className="lab-field"><span>Billing price</span><p className="text-sm text-slate-700">{row ? billingPrice(row.price) : 'Set after saving'} · <a href="/billing?tab=Pricing" className="font-semibold underline">set in Billing → Pricing</a> (service LAB-{(form.code || 'CODE').toUpperCase()})</p></div></div>
    <label className="lab-checkbox"><input type="checkbox" checked={form.active} onChange={(event) => change('active', event.target.checked)}/> Active in the catalog</label>
    <label className="lab-checkbox"><input type="checkbox" checked={form.sensitive} onChange={(event) => change('sensitive', event.target.checked)}/> Sensitive: give the result in person (it is never shown in the patient app)</label>
    <div className="lab-dialog-actions"><ActionButton onClick={onClose} disabled={busy}>Close</ActionButton><ActionButton variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : row ? 'Save changes' : 'Create test'}</ActionButton></div>
  </form></LaboratoryDialog>;
}
