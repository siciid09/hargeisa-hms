'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  LAB_PAGE_SIZE, asRecord, displayPatientName, fieldText, formatLabDate, labPage,
  labRequest, queryPath, useDebouncedValue, useLabPage,
} from './laboratory-api';
import {
  ActionButton, LabEmpty, LabLoading, LabNotice, LabPagination, LaboratoryDialog,
  PatientPicker, SectionHeading, SelectField, StatusPill, formErrorText,
} from './laboratory-shared';
import type { PatientChoice } from './laboratory-shared';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { LAB_UNITS } from '@/lib/form-options';

type Row = Record<string, unknown>;
type Props = { token: string; permissions: Set<string>; initialStatus?: string; initialCritical?: string; initialResultId?: string; onInitialResultConsumed?: () => void };
type Order = Row & { id: string; patientId?: string; encounterId?: string; testNames?: string };
type ResultItem = {
  id?: string; analyteCode: string; analyteName: string; valueNumeric: string; valueText: string; unit: string;
  referenceLow: string; referenceHigh: string; referenceText: string; interpretation: string; abnormalFlag: string; sortOrder: number;
};

const v = (row: Row, ...keys: string[]) => fieldText(row, ...keys);
const emptyItem = (sortOrder: number): ResultItem => ({ id: undefined, analyteCode: '', analyteName: '', valueNumeric: '', valueText: '', unit: '', referenceLow: '', referenceHigh: '', referenceText: '', interpretation: '', abnormalFlag: '', sortOrder });
const statusOptions = ['', 'draft', 'preliminary', 'final', 'corrected', 'cancelled'];

export function LaboratoryResults({ token, permissions, initialStatus, initialCritical, initialResultId, onInitialResultConsumed }: Props) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(initialStatus ?? '');
  const [critical, setCritical] = useState(initialCritical ?? '');
  const [patient, setPatient] = useState<PatientChoice | null>(null);
  const [orderId, setOrderId] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [openCreate, setOpenCreate] = useState(false);
  const params = new URLSearchParams({ limit: String(LAB_PAGE_SIZE), offset: String((page - 1) * LAB_PAGE_SIZE) });
  if (patient?.id) params.set('patientId', patient.id);
  if (patient?.id && orderId) params.set('labOrderId', orderId);
  const patientOrders = useLabPage<Row>(token, patient?.id ? queryPath('/api/v1/lab-orders', new URLSearchParams({ patientId: patient.id, limit: '50', offset: '0' })) : '');
  if (status) params.set('resultStatus', status);
  if (critical) params.set('criticalResult', critical);
  const listing = useLabPage<Row>(token, queryPath('/api/v1/lab-results', params));
  const refresh = () => listing.refresh();
  const canCreate = permissions.has('lab_results.create') && permissions.has('patients.read') && permissions.has('lab_orders.read');
  useEffect(() => {
    if (!initialResultId) return;
    const timer = window.setTimeout(() => { setSelectedId(initialResultId); onInitialResultConsumed?.(); }, 0);
    return () => window.clearTimeout(timer);
  }, [initialResultId, onInitialResultConsumed]);

  return <section className="lab-section">
    <SectionHeading title="Results" description="Enter, review, verify, and correct results with traceable order-item links." action={canCreate ? <ActionButton variant="primary" onClick={() => setOpenCreate(true)}>Create result</ActionButton> : undefined}/>
    {permissions.has('lab_results.create') && !canCreate && <LabNotice kind="info">Result entry also requires patient and order read access to select the exact ordered test.</LabNotice>}
    <div className="lab-toolbar">
      <div className="lab-toolbar-picker"><PatientPicker token={token} value={patient} onChange={(value) => { setPatient(value); setPage(1); }} label="Patient filter" required={false}/></div>
      {patient?.id && <label className="lab-field"><span>Order</span><select value={orderId} onChange={(event) => { setOrderId(event.target.value); setPage(1); }}><option value="">All orders for this patient</option>{patientOrders.items.map((o) => <option key={String(o.id)} value={String(o.id)}>{[o.orderedAt ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(String(o.orderedAt))) : 'Order', String(o.status ?? '').replaceAll('_', ' ')].join(' · ')}</option>)}</select></label>}
      <SelectField label="Result status" value={status} onChange={(value) => { setStatus(value); setPage(1); }} options={statusOptions.map((item) => ({ value: item, label: item || 'All statuses' }))}/>
      <SelectField label="Critical" value={critical} onChange={(value) => { setCritical(value); setPage(1); }} options={[{ value: '', label: 'All results' }, { value: 'true', label: 'Critical only' }, { value: 'false', label: 'Not critical' }]}/>
      <ActionButton onClick={refresh} disabled={listing.loading}>Refresh</ActionButton>
    </div>
    {listing.error && <LabNotice>{listing.error}</LabNotice>}
    {listing.loading && listing.items.length === 0 ? <LabLoading label="Loading laboratory results"/> : listing.items.length === 0 ? <LabEmpty title="No results found" detail="Results matching these filters will appear here." action={canCreate ? <ActionButton variant="primary" onClick={() => setOpenCreate(true)}>Create a result</ActionButton> : undefined}/> :
      <div className="lab-table-scroll"><table className="lab-table"><caption className="lab-visually-hidden">Laboratory results</caption><thead><tr><th>Patient</th><th>Ordered test</th><th>Order item</th><th>Result</th><th>Verification</th><th>Critical notification</th><th>Reported</th><th>Actions</th></tr></thead><tbody>{listing.items.map((row) => <tr key={v(row, 'id')}>
        <td><strong>{displayPatientName(row)}</strong><small>{v(row, 'mrn', 'medicalRecordNumber') || 'No MRN'}</small></td>
        <td><strong>{v(row, 'orderedTestName', 'ordered_test_name') || 'Legacy test association unavailable'}</strong><small>{v(row, 'orderedTestCode', 'ordered_test_code')}</small></td>
        <td>{v(row, 'orderedTestName', 'ordered_test_name') || (v(row, 'labOrderItemId', 'lab_order_item_id') ? 'Ordered test' : 'Not linked to an ordered test')}</td>
        <td><StatusPill status={v(row, 'resultStatus', 'result_status')}/></td><td>{v(row, 'verifiedAt', 'verified_at') ? `Verified ${formatLabDate(v(row, 'verifiedAt', 'verified_at'))}` : 'Awaiting verification'}</td>
        <td>{fieldText(row, 'criticalResult', 'critical_result') === 'true' ? <><StatusPill status="critical" critical/><small>{v(row, 'criticalNotifiedAt', 'critical_notified_at') ? `Notified ${formatLabDate(v(row, 'criticalNotifiedAt', 'critical_notified_at'))}` : 'Notification pending'}</small></> : '—'}</td>
        <td>{formatLabDate(v(row, 'resultedAt', 'resulted_at', 'createdAt', 'created_at'))}</td><td><ActionButton onClick={() => setSelectedId(v(row, 'id'))}>Review</ActionButton></td>
      </tr>)}</tbody></table></div>}
    <LabPagination page={page} total={listing.total} loading={listing.loading} onPageChange={setPage}/>
    {openCreate && <CreateResultDialog token={token} permissions={permissions} onClose={() => setOpenCreate(false)} onCreated={(id) => { setOpenCreate(false); refresh(); setSelectedId(id); }}/ >}
    {selectedId && <ResultWorkbench key={selectedId} id={selectedId} token={token} permissions={permissions} onClose={() => setSelectedId('')} onUpdated={refresh}/>}
  </section>;
}

function CreateResultDialog({ token, permissions, onClose, onCreated }: { token: string; permissions: Set<string>; onClose: () => void; onCreated: (id: string) => void }) {
  const [patient, setPatient] = useState<PatientChoice | null>(null);
  const [orderId, setOrderId] = useState('');
  const [orderItemId, setOrderItemId] = useState('');
  const [specimenId, setSpecimenId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const orders = useLabPage<Order>(token, patient && permissions.has('lab_orders.read') ? `/api/v1/lab-orders?patientId=${encodeURIComponent(patient.id)}&limit=100&offset=0` : '');
  const order = orders.items.find((item) => item.id === orderId);
  const orderItems = useLabPage<Row>(token, orderId ? `/api/v1/lab-orders/${encodeURIComponent(orderId)}/items` : '');
  const specimens = useLabPage<Row>(token, orderId && permissions.has('specimens.read') ? `/api/v1/specimens?labOrderId=${encodeURIComponent(orderId)}&limit=100&offset=0` : '');
  const selectable = orderItems.items;

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError('');
    if (!patient || !order || !orderItemId) { setError('Select the patient, order, and exact ordered test item.'); return; }
    setBusy(true);
    try {
      const result = await labRequest<Row>(token, '/api/v1/lab-results', { method: 'POST', body: JSON.stringify({
        patientId: patient.id, labOrderId: order.id, labOrderItemId: orderItemId,
        encounterId: v(order, 'encounterId', 'encounter_id') || null, specimenId: specimenId || null,
      }) });
      const id = v(result, 'id');
      if (!id) throw new Error('The result was created, but the API did not return its identifier. Refresh the results list.');
      onCreated(id);
    } catch (cause) { setError(formErrorText(cause)); }
    finally { setBusy(false); }
  }

  return <LaboratoryDialog title="Create result" description="Choose the precise order item this result belongs to." onClose={onClose} closeDisabled={busy}>
    <form className="lab-form" onSubmit={(event) => void submit(event)}>
      {error && <LabNotice>{error}</LabNotice>}
      <PatientPicker token={token} value={patient} onChange={(value) => { setPatient(value); setOrderId(''); setOrderItemId(''); setSpecimenId(''); }}/>
      <SelectField label="Laboratory order" value={orderId} onChange={(value) => { setOrderId(value); setOrderItemId(''); setSpecimenId(''); }} options={[{ value: '', label: patient ? 'Select an order' : 'Choose a patient first' }, ...orders.items.filter((item) => item.status !== 'cancelled').map((item) => ({ value: item.id, label: `${item.testNames || 'Laboratory order'} · ${item.status || ''}` }))]} disabled={!patient || orders.loading} required/>
      <SelectField label="Exact ordered test" value={orderItemId} onChange={setOrderItemId} options={[{ value: '', label: selectable.length ? 'Select ordered test' : 'Order has no available test items' }, ...selectable.map((item) => ({ value: v(item, 'id'), label: `${v(item, 'testCodeSnapshot', 'test_code_snapshot')} · ${v(item, 'testNameSnapshot', 'test_name_snapshot')}` }))]} disabled={!orderId || orderItems.loading} required/>
      <p className="lab-field-hint">The selected order item ID is saved on the result. Test identity is not inferred from text.</p>
      {permissions.has('specimens.read') && <SelectField label="Specimen (optional)" value={specimenId} onChange={setSpecimenId} options={[{ value: '', label: specimens.items.length ? 'No specimen selected' : 'No linked specimens available' }, ...specimens.items.map((item) => ({ value: v(item, 'id'), label: `${v(item, 'accessionNumber', 'accession_number') || 'No accession'} · ${v(item, 'specimenType', 'specimen_type')} (${v(item, 'status')})` }))]} disabled={!orderId || specimens.loading}/>}
      <div className="lab-dialog-actions"><ActionButton onClick={onClose} disabled={busy}>Close</ActionButton><ActionButton type="submit" variant="primary" disabled={busy || !patient || !orderItemId}>{busy ? 'Creating…' : 'Create draft result'}</ActionButton></div>
    </form>
  </LaboratoryDialog>;
}

function ResultWorkbench({ id, token, permissions, onClose, onUpdated }: { id: string; token: string; permissions: Set<string>; onClose: () => void; onUpdated: () => void }) {
  const [result, setResult] = useState<Row | null>(null);
  const [items, setItems] = useState<Row[]>([]);
  const [versions, setVersions] = useState<Row[]>([]);
  const [draftItems, setDraftItems] = useState<ResultItem[]>([]);
  const [resultText, setResultText] = useState('');
  const [conclusion, setConclusion] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [notify, setNotify] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [method, setMethod] = useState('');
  const [notes, setNotes] = useState('');
  const [staffSearch, setStaffSearch] = useState('');
  const [showCorrection, setShowCorrection] = useState(false);
  const [showCancel, setShowCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionText, setCorrectionText] = useState('');
  const [correctionConclusion, setCorrectionConclusion] = useState('');
  const [correctionItems, setCorrectionItems] = useState<ResultItem[]>([]);
  const staffQuery = useDebouncedValue(staffSearch.trim());
  const staffResults = useLabPage<Row>(token, permissions.has('staff.read') && notify && staffQuery.length >= 2 ? `/api/v1/staff?q=${encodeURIComponent(staffQuery)}&page=1&limit=20` : '');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const fetched = await labRequest<Row>(token, `/api/v1/lab-results/${encodeURIComponent(id)}`);
      setResult(fetched); setResultText(v(fetched, 'resultText', 'result_text')); setConclusion(v(fetched, 'conclusion'));
      const requests: Promise<unknown>[] = [];
      if (permissions.has('lab_result_items.read')) requests.push(labPage<Row>(token, `/api/v1/lab-results/${encodeURIComponent(id)}/items?labResultId=${encodeURIComponent(id)}&limit=100&offset=0`).then((data) => { setItems(data.items); return data.items; }));
      if (permissions.has('lab_results.read')) requests.push(labPage<Row>(token, `/api/v1/lab-results/${encodeURIComponent(id)}/versions?limit=100&offset=0`).then((data) => { setVersions(data.items); return data.items; }));
      const settled = await Promise.allSettled(requests);
      const failed = settled.find((item) => item.status === 'rejected') as PromiseRejectedResult | undefined;
      if (failed) setError(formErrorText(failed.reason));
    } catch (cause) { setError(formErrorText(cause)); }
    finally { setLoading(false); }
  }, [id, permissions, token]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const status = v(result ?? {}, 'resultStatus', 'result_status');
  const finalized = ['final', 'corrected', 'cancelled'].includes(status);
  const critical = fieldText(result ?? {}, 'criticalResult', 'critical_result') === 'true';
  const notified = Boolean(v(result ?? {}, 'criticalNotifiedAt', 'critical_notified_at'));
  const exactOrderItem = v(result ?? {}, 'labOrderItemId', 'lab_order_item_id');

  function updateDraft(index: number, key: keyof ResultItem, next: string) {
    setDraftItems((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, [key]: next } : item));
  }
  function updateCorrection(index: number, key: keyof ResultItem, next: string) {
    setCorrectionItems((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, [key]: next } : item));
  }

  function itemPayload(item: ResultItem, index: number) {
    return {
      analyteCode: item.analyteCode.trim() || null, analyteName: item.analyteName.trim(),
      valueNumeric: item.valueNumeric.trim() ? Number(item.valueNumeric) : null, valueText: item.valueText.trim() || null,
      unit: item.unit.trim() || null, referenceLow: item.referenceLow.trim() ? Number(item.referenceLow) : null,
      referenceHigh: item.referenceHigh.trim() ? Number(item.referenceHigh) : null, referenceText: item.referenceText.trim() || null,
      interpretation: item.interpretation.trim() || null, abnormalFlag: item.abnormalFlag.trim() || null, sortOrder: index,
    };
  }

  async function saveDraft() {
    setBusy(true); setError(''); setNotice('');
    try {
      await labRequest(token, `/api/v1/lab-results/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ resultText: resultText.trim() || null, conclusion: conclusion.trim() || null }) });
      for (const [index, item] of draftItems.entries()) {
        if (!item.analyteName.trim() || (!item.valueNumeric.trim() && !item.valueText.trim())) throw new Error(`Analyte ${index + 1} needs a name and a numeric or text value.`);
        await labRequest(token, '/api/v1/lab-result-items', { method: 'POST', body: JSON.stringify({ labResultId: id, ...itemPayload(item, items.length + index) }) });
        setDraftItems((pending) => pending.slice(1));
      }
      setNotice('Draft saved. The latest result state is loaded from the server.'); await load(); onUpdated();
    } catch (cause) { setError(formErrorText(cause)); await load(); }
    finally { setBusy(false); }
  }

  async function action(name: string, body: Row = {}) {
    setBusy(true); setError(''); setNotice('');
    try {
      if (name === 'critical-notification') {
        await labRequest(token, `/api/v1/lab-results/${encodeURIComponent(id)}/${name}`, { method: 'POST', body: JSON.stringify({ recipientStaffId: recipient, method, notes: notes.trim() || undefined }) });
        setNotify(false);
      } else if (name === 'correct') {
        await labRequest(token, `/api/v1/lab-results/${encodeURIComponent(id)}/correct`, { method: 'POST', body: JSON.stringify(body) });
        setShowCorrection(false);
      } else await labRequest(token, `/api/v1/lab-results/${encodeURIComponent(id)}/${name}`, { method: 'POST', body: JSON.stringify(body) });
      // Plain words for each action (was e.g. "Result verify recorded.").
      const done: Record<string, string> = { preliminary: 'Result released as preliminary.', verify: 'Result verified. The doctor can now see it.', cancel: 'Result cancelled.', critical: 'Result marked critical.', correct: 'Correction saved.', 'critical-notification': 'Critical result call recorded.' };
      setNotice(done[name] ?? `Result ${name.replaceAll('-', ' ')} recorded.`); await load(); onUpdated();
    } catch (cause) { setError(formErrorText(cause)); }
    finally { setBusy(false); }
  }

  async function openCorrection() {
    setCorrectionReason(''); setCorrectionText(v(result ?? {}, 'resultText', 'result_text')); setCorrectionConclusion(v(result ?? {}, 'conclusion'));
    setCorrectionItems(items.map((item, index) => ({
      id: v(item, 'id'), analyteCode: v(item, 'analyteCode', 'analyte_code'), analyteName: v(item, 'analyteName', 'analyte_name'),
      valueNumeric: item.valueNumeric == null && item.value_numeric == null ? '' : String(item.valueNumeric ?? item.value_numeric),
      valueText: v(item, 'valueText', 'value_text'), unit: v(item, 'unit'),
      referenceLow: item.referenceLow == null && item.reference_low == null ? '' : String(item.referenceLow ?? item.reference_low),
      referenceHigh: item.referenceHigh == null && item.reference_high == null ? '' : String(item.referenceHigh ?? item.reference_high),
      referenceText: v(item, 'referenceText', 'reference_text'), interpretation: v(item, 'interpretation'), abnormalFlag: v(item, 'abnormalFlag', 'abnormal_flag'), sortOrder: Number(item.sortOrder ?? item.sort_order ?? index),
    })));
    setShowCorrection(true);
  }

  const canEdit = !finalized && status !== '' && permissions.has('lab_results.update');
  return <LaboratoryDialog title="Result workbench" description="Review the exact order-item association, values, verification, and version history." size="wide" onClose={onClose} closeDisabled={busy}>
    {error && <LabNotice>{error}</LabNotice>}{notice && <LabNotice kind="success">{notice}</LabNotice>}
    {loading && !result ? <LabLoading label="Loading result and version history"/> : result && <>
      <div className="lab-detail-heading"><div><StatusPill status={status} critical={critical}/><h3>{displayPatientName(result)}</h3><p>{v(result, 'mrn', 'medicalRecordNumber') || 'No MRN'}</p></div><span>Reported {formatLabDate(v(result, 'resultedAt', 'resulted_at', 'createdAt', 'created_at'))}</span></div>
      <dl className="lab-detail-grid"><div><dt>Exact ordered test</dt><dd><strong>{v(result, 'orderedTestName', 'ordered_test_name') || 'Test association unavailable'}</strong><small>{v(result, 'orderedTestCode', 'ordered_test_code')}</small></dd></div><div><dt>Order item ID</dt><dd><code>{exactOrderItem || 'Missing association'}</code></dd></div><div><dt>Catalog test ID</dt><dd>{[v(result, 'orderedTestCode', 'ordered_test_code'), v(result, 'orderedTestName', 'ordered_test_name')].filter(Boolean).join(' · ') || 'Legacy test not recorded'}</dd></div><div><dt>Order / encounter</dt><dd>{v(result, 'labOrderId', 'lab_order_id') ? 'Linked laboratory order' : 'Not linked'}<small>{v(result, 'encounterId', 'encounter_id') || 'No encounter'}</small></dd></div><div><dt>Specimen</dt><dd>{v(result, 'specimenId', 'specimen_id') ? 'Specimen linked' : 'No specimen linked'}</dd></div><div><dt>Verifier</dt><dd>{v(result, 'verifiedByStaffName', 'verifiedByStaffId', 'verified_by_staff_id') || 'Not verified'}<small>{formatLabDate(v(result, 'verifiedAt', 'verified_at'))}</small></dd></div>
        {critical && <div className="lab-critical-notice"><dt>Critical notification</dt><dd>{notified ? `Recorded ${formatLabDate(v(result, 'criticalNotifiedAt', 'critical_notified_at'))}` : 'Notification required'}<small>{v(result, 'criticalNotifiedToStaffId', 'critical_notified_to_staff_id') || 'Recipient not recorded'}</small></dd></div>}</dl>
      <label className="lab-field"><span>Result narrative</span><textarea value={resultText} onChange={(event) => setResultText(event.target.value)} rows={4} disabled={!canEdit}/></label>
      <label className="lab-field"><span>Conclusion</span><textarea value={conclusion} onChange={(event) => setConclusion(event.target.value)} rows={2} disabled={!canEdit}/></label>
      <section className="lab-result-items"><div className="lab-subheading-row"><h3 className="lab-subheading">Analyte values</h3>{canEdit && permissions.has('lab_result_items.create') && <ActionButton onClick={() => setDraftItems((items) => [...items, emptyItem(items.length)])}>Add analyte</ActionButton>}</div>
        {!permissions.has('lab_result_items.read') ? <p className="lab-muted">You cannot see the result values.</p> : <>
          {items.length > 0 && <div className="lab-table-scroll"><table className="lab-table lab-result-item-table"><caption className="lab-visually-hidden">Recorded laboratory analytes</caption><thead><tr><th>Code</th><th>Analyte</th><th>Numeric</th><th>Text</th><th>Unit</th><th>Reference range</th><th>Interpretation / flag</th></tr></thead><tbody>{items.map((item) => <tr key={v(item, 'id')}><td>{v(item, 'analyteCode', 'analyte_code') || '—'}</td><td><strong>{v(item, 'analyteName', 'analyte_name')}</strong></td><td>{v(item, 'valueNumeric', 'value_numeric')}</td><td>{v(item, 'valueText', 'value_text')}</td><td>{v(item, 'unit') || '—'}</td><td>{v(item, 'referenceText', 'reference_text') || [v(item, 'referenceLow', 'reference_low'), v(item, 'referenceHigh', 'reference_high')].filter(Boolean).join(' – ') || '—'}</td><td>{v(item, 'interpretation') || '—'}{v(item, 'abnormalFlag', 'abnormal_flag') && <small>{v(item, 'abnormalFlag', 'abnormal_flag')}</small>}</td></tr>)}</tbody></table></div>}
          {items.length === 0 && draftItems.length === 0 && <p className="lab-muted">No analyte values have been recorded.</p>}
          {draftItems.length > 0 && <ItemEditor items={draftItems} onChange={updateDraft} onRemove={(index) => setDraftItems((current) => current.filter((_, itemIndex) => itemIndex !== index))} disabled={!canEdit}/>}
        </>}
      </section>
      {canEdit && permissions.has('lab_results.update') && <ActionButton variant="primary" disabled={busy} onClick={() => void saveDraft()}>{busy ? 'Saving…' : 'Save draft'}</ActionButton>}
      <div className="lab-workflow-actions">
        {status === 'draft' && permissions.has('lab_results.update') && <ActionButton disabled={busy} onClick={() => void action('preliminary')}>Release preliminary</ActionButton>}
        {status === 'preliminary' && permissions.has('lab_results.verify') && <ActionButton variant="primary" disabled={busy || (critical && !notified)} onClick={() => void action('verify')}>Verify and finalize</ActionButton>}
        {status === 'preliminary' && critical && !notified && <p className="lab-inline-help">Record critical notification before finalizing this result.</p>}
        {['draft', 'preliminary'].includes(status) && !critical && permissions.has('lab_results.update') && <ActionButton variant="danger" disabled={busy} onClick={() => void action('critical')}>Mark critical</ActionButton>}
        {critical && !notified && permissions.has('lab_results.critical_notify') && <ActionButton variant="danger" disabled={busy} onClick={() => setNotify((value) => !value)}>Record critical notification</ActionButton>}
        {['draft', 'preliminary'].includes(status) && permissions.has('lab_results.update') && <ActionButton variant="danger" disabled={busy} onClick={() => { setCancelReason(''); setShowCancel(true); }}>Cancel result</ActionButton>}
        {['final', 'corrected'].includes(status) && permissions.has('lab_results.correct') && <ActionButton variant="danger" disabled={busy} onClick={() => void openCorrection()}>Correct finalized result</ActionButton>}
      </div>
      {showCancel && <section className="lab-inline-form"><h3 className="lab-subheading">Cancel result</h3><label className="lab-field"><span>Cancellation reason <b className="lab-required">*</b></span><textarea value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} rows={2} maxLength={2000}/></label><div className="lab-workflow-actions"><ActionButton variant="danger" disabled={busy || !cancelReason.trim()} onClick={() => void action('cancel', { reason: cancelReason.trim() })}>Confirm cancellation</ActionButton><ActionButton onClick={() => setShowCancel(false)}>Keep result</ActionButton></div></section>}
      {notify && <section className="lab-inline-form"><h3 className="lab-subheading">Critical notification record</h3><p className="lab-muted">This records the notification through the authorized backend workflow; it does not send a message.</p>
        {!permissions.has('staff.read') ? <LabNotice kind="info">Ask a senior colleague to record who was told.</LabNotice> : <><label className="lab-field"><span>Search recipient staff</span><input value={staffSearch} onChange={(event) => setStaffSearch(event.target.value)} placeholder="Search staff"/></label><SelectField label="Recipient" value={recipient} onChange={setRecipient} options={[{ value: '', label: staffResults.loading ? 'Loading staff' : 'Select recipient' }, ...staffResults.items.map((staff) => ({ value: v(staff, 'id'), label: `${displayPatientName(staff)}${v(staff, 'professionalTitle', 'professional_title') ? ` · ${v(staff, 'professionalTitle', 'professional_title')}` : ''}` }))]} disabled={staffResults.loading || staffResults.items.length === 0}/></>}
        <label className="lab-field"><span>Notification method</span><input value={method} onChange={(event) => setMethod(event.target.value)} placeholder="Phone, in person, etc." required/></label><label className="lab-field"><span>Notes (optional)</span><textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={2}/></label>
        <div className="lab-workflow-actions"><ActionButton variant="danger" disabled={busy || !recipient || !method.trim()} onClick={() => void action('critical-notification')}>Save notification record</ActionButton><ActionButton onClick={() => setNotify(false)}>Close</ActionButton></div>
      </section>}
      {versions.length > 0 && <section className="lab-version-history"><h3 className="lab-subheading">Correction history</h3>{versions.map((version) => {
        const snapshot = asRecord(version.snapshot); const snapResult = asRecord(snapshot.result); const snapItems = Array.isArray(snapshot.items) ? snapshot.items as Row[] : [];
        return <details className="lab-version" key={v(version, 'id')}><summary><strong>Version {v(version, 'versionNumber', 'version_number')}</strong><span>{formatLabDate(v(version, 'createdAt', 'created_at'))}</span><span>{v(version, 'actorName', 'actor_name') || 'Staff record unavailable'}</span></summary><p><b>Correction reason:</b> {v(version, 'correctionReason', 'correction_reason') || 'Not recorded'}</p><p><b>Previous narrative:</b> {v(snapResult, 'resultText', 'result_text') || '—'}</p><p><b>Previous conclusion:</b> {v(snapResult, 'conclusion') || '—'}</p>{snapItems.length > 0 && <ul>{snapItems.map((item, index) => <li key={`${v(item, 'id')}-${index}`}>{v(item, 'analyteName', 'analyte_name')}: {v(item, 'valueNumeric', 'value_numeric') || v(item, 'valueText', 'value_text')} {v(item, 'unit')}</li>)}</ul>}</details>;
      })}</section>}
    </>}
    {showCorrection && <CorrectionDialog busy={busy} reason={correctionReason} resultText={correctionText} conclusion={correctionConclusion} items={correctionItems} setReason={setCorrectionReason} setText={setCorrectionText} setConclusion={setCorrectionConclusion} setItems={setCorrectionItems} updateItem={updateCorrection} onClose={() => setShowCorrection(false)} onSave={() => {
      if (!correctionReason.trim()) { setError('A correction reason is required.'); return; }
      const payload: Row = { reason: correctionReason.trim(), resultText: correctionText.trim() || null, conclusion: correctionConclusion.trim() || null };
      if (items.length > 0 && correctionItems.length === 0) { setError('Keep at least one analyte when correcting a result that already has analyte values.'); return; }
      if (correctionItems.length) {
        if (correctionItems.some((item) => !item.analyteName.trim() || (!item.valueNumeric.trim() && !item.valueText.trim()))) { setError('Every corrected analyte needs a name and numeric or text value.'); return; }
        payload.items = correctionItems.map(itemPayload);
      }
      void action('correct', payload);
    }}/ >}
  </LaboratoryDialog>;
}

function ItemEditor({ items, onChange, onRemove, disabled }: { items: ResultItem[]; onChange: (index: number, key: keyof ResultItem, value: string) => void; onRemove: (index: number) => void; disabled: boolean }) {
  const fields: Array<{ key: keyof ResultItem; label: string; type?: string }> = [
    { key: 'analyteCode', label: 'Analyte code' }, { key: 'analyteName', label: 'Analyte name' }, { key: 'valueNumeric', label: 'Numeric value', type: 'number' },
    { key: 'valueText', label: 'Text value' }, { key: 'unit', label: 'Unit' }, { key: 'referenceLow', label: 'Reference low', type: 'number' },
    { key: 'referenceHigh', label: 'Reference high', type: 'number' }, { key: 'referenceText', label: 'Reference text' }, { key: 'interpretation', label: 'Interpretation' }, { key: 'abnormalFlag', label: 'Abnormal flag' },
  ];
  return <div className="lab-item-editor">{items.map((item, index) => <fieldset key={`${item.id || 'new'}-${index}`} disabled={disabled}><legend>Analyte {index + 1}</legend><div className="lab-analyte-grid">{fields.map((field) => <label className="lab-field" key={field.key}><span>{field.label}</span>{field.key === 'unit' ? <ChoiceSelect allowOther aria-label="Unit" options={LAB_UNITS} value={item[field.key] as string} onChange={(value) => onChange(index, field.key, value)} /> : <input type={field.type ?? 'text'} step={field.type === 'number' ? 'any' : undefined} value={item[field.key] as string} onChange={(event) => onChange(index, field.key, event.target.value)}/>}</label>)}</div><button type="button" className="lab-text-button btn-tone btn-danger" onClick={() => onRemove(index)} disabled={disabled}>Remove analyte</button></fieldset>)}</div>;
}

function CorrectionDialog({ busy, reason, resultText, conclusion, items, setReason, setText, setConclusion, setItems, updateItem, onClose, onSave }: {
  busy: boolean; reason: string; resultText: string; conclusion: string; items: ResultItem[]; setReason: (value: string) => void;
  setText: (value: string) => void; setConclusion: (value: string) => void; setItems: (items: ResultItem[]) => void;
  updateItem: (index: number, key: keyof ResultItem, value: string) => void; onClose: () => void; onSave: () => void;
}) {
  return <LaboratoryDialog title="Correct finalized result" description="A new correction version preserves the prior result snapshot and reason." size="wide" closeDisabled={busy} onClose={onClose}>
    <div className="lab-form"><label className="lab-field"><span>Correction reason <b className="lab-required">*</b></span><textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={2000} required/></label>
      <label className="lab-field"><span>Corrected narrative</span><textarea value={resultText} onChange={(event) => setText(event.target.value)} rows={3} maxLength={10000}/></label><label className="lab-field"><span>Corrected conclusion</span><textarea value={conclusion} onChange={(event) => setConclusion(event.target.value)} rows={2} maxLength={10000}/></label>
      <div className="lab-subheading-row"><h3 className="lab-subheading">Corrected analyte values</h3><ActionButton onClick={() => setItems([...items, emptyItem(items.length)])} disabled={busy}>Add analyte</ActionButton></div>
      {items.length > 0 ? <ItemEditor items={items} onChange={updateItem} onRemove={(index) => setItems(items.filter((_, itemIndex) => itemIndex !== index))} disabled={busy}/> : <p className="lab-muted">No analyte values are linked to this result.</p>}
      <div className="lab-dialog-actions"><ActionButton onClick={onClose} disabled={busy}>Close</ActionButton><ActionButton variant="danger" onClick={onSave} disabled={busy || !reason.trim()}>Record correction</ActionButton></div>
    </div>
  </LaboratoryDialog>;
}
