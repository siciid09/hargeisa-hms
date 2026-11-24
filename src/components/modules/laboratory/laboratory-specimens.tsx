'use client';

// Specimens (backlog 2026-11-21 item 2): every specimen gets a short tube code such as KMU755,
// shown big next to the patient; the lab picks the specimen type from a list; a tube label with a
// barcode can be printed; typing a full code in the search opens that specimen and its results.
import { useEffect, useState } from 'react';
import { code39Bars } from '@/lib/code39';
import { SPECIMEN_TYPES, knownSpecimenType } from '@/lib/specimen-types';
import {
  LAB_PAGE_SIZE, displayPatientName, fieldText, formatLabDate,
  labRequest, queryPath, useDebouncedValue, useLabPage,
} from './laboratory-api';
import {
  ActionButton, LabEmpty, LabLoading, LabNotice, LabPagination, LaboratoryDialog,
  PatientPicker, SectionHeading, SelectField, StatusPill, formErrorText,
} from './laboratory-shared';
import type { PatientChoice } from './laboratory-shared';

type Row = Record<string, unknown>;
type Props = { token: string; permissions: Set<string>; initialStatus?: string; initialCode?: string };
type Order = Row & { id: string; patientId?: string; status?: string; testNames?: string };

const statuses = ['', 'pending', 'collected', 'received', 'processing', 'processed', 'rejected'];
const v = (row: Row, ...keys: string[]) => fieldText(row, ...keys);
const codeOf = (row: Row) => v(row, 'accessionNumber', 'accession_number');
const mrnText = (row: Row) => { const mrn = v(row, 'mrn', 'medicalRecordNumber'); return !mrn ? 'MRN —' : /^mrn/i.test(mrn) ? mrn : `MRN ${mrn}`; };
/** Same rule as the server: three safe letters then three digits 2-9. */
const FULL_CODE = /^[ABCDEFGHJKMNPQRSTUVWXYZ]{3}[2-9]{3}$/;
const cleanCode = (value: string) => value.toUpperCase().replace(/[\s-]+/g, '');

export function SpecimenCode({ code, size = 'md' }: { code: string; size?: 'md' | 'lg' }) {
  if (!code) return <span className="lab-specimen-code lab-specimen-code-empty" aria-label="No code">—</span>;
  return <span className={`lab-specimen-code${size === 'lg' ? ' lab-specimen-code-lg' : ''}`} aria-label={`Specimen code ${code.split('').join(' ')}`}>{code}</span>;
}

export function LaboratorySpecimens({ token, permissions, initialStatus, initialCode }: Props) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(initialStatus ?? '');
  const [patient, setPatient] = useState<PatientChoice | null>(null);
  const [accession, setAccession] = useState(initialCode ?? '');
  const accessionQuery = useDebouncedValue(cleanCode(accession.trim()));
  const [dialog, setDialog] = useState<'create' | 'detail' | null>(null);
  const [selected, setSelected] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [openedCode, setOpenedCode] = useState('');
  const params = new URLSearchParams({ limit: String(LAB_PAGE_SIZE), offset: String((page - 1) * LAB_PAGE_SIZE) });
  if (status) params.set('status', status);
  if (patient?.id) params.set('patientId', patient.id);
  if (accessionQuery) params.set('accessionNumber', accessionQuery);
  const listing = useLabPage<Row>(token, queryPath('/api/v1/specimens', params));
  const refresh = () => listing.refresh();

  // A complete code typed (or scanned) into the search opens that specimen directly.
  useEffect(() => {
    if (!FULL_CODE.test(accessionQuery) || listing.loading || openedCode === accessionQuery) return;
    const exact = listing.items.filter((row) => codeOf(row).toUpperCase() === accessionQuery);
    if (exact.length !== 1) return;
    const timer = window.setTimeout(() => { setOpenedCode(accessionQuery); setSelected(exact[0]); setDialog('detail'); setError(''); setNotice(''); }, 0);
    return () => window.clearTimeout(timer);
  }, [accessionQuery, listing.items, listing.loading, openedCode]);

  async function openDetail(row: Row) {
    setSelected(row); setDialog('detail'); setError(''); setNotice('');
    try { setSelected(await labRequest<Row>(token, `/api/v1/specimens/${encodeURIComponent(v(row, 'id'))}`)); } catch { /* keep the list row */ }
  }

  async function act(action: string, body: Row = {}) {
    if (!selected) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await labRequest(token, `/api/v1/specimens/${encodeURIComponent(v(selected, 'id'))}/${action}`, { method: 'POST', body: JSON.stringify(body) });
      const updated = await labRequest<Row>(token, `/api/v1/specimens/${encodeURIComponent(v(selected, 'id'))}`);
      const actionLabel = action === 'complete' ? 'marked processed' : action === 'reject' ? 'rejected' : action === 'process' ? 'moved to processing' : action === 'collect' ? 'collection recorded' : 'received';
      setSelected(updated); setNotice(`Specimen ${actionLabel}.`); refresh();
    } catch (cause) { setError(formErrorText(cause)); }
    finally { setBusy(false); }
  }

  const canCreate = permissions.has('specimens.create') && permissions.has('patients.read');
  return <section className="lab-section">
    <SectionHeading title="Specimens" description="Each specimen gets a short tube code (for example KMU755). Scan or type the code to open it." action={canCreate ? <ActionButton variant="primary" onClick={() => { setDialog('create'); setError(''); }}>Register specimen</ActionButton> : undefined}/>
    {permissions.has('specimens.create') && !canCreate && <LabNotice kind="info">Specimen registration requires patient directory read access for patient selection.</LabNotice>}
    {notice && !dialog && <LabNotice kind="success" onDismiss={() => setNotice('')}>{notice}</LabNotice>}
    <div className="lab-toolbar">
      <label className="lab-field"><span>Specimen code</span><input type="search" value={accession} onChange={(event) => { setAccession(event.target.value); setPage(1); setOpenedCode(''); }} placeholder="Scan or type a code, e.g. KMU755" autoComplete="off"/></label>
      <div className="lab-toolbar-picker"><PatientPicker token={token} value={patient} onChange={(value) => { setPatient(value); setPage(1); }} label="Patient filter" required={false}/></div>
      <SelectField label="Status" value={status} onChange={(value) => { setStatus(value); setPage(1); }} options={statuses.map((item) => ({ value: item, label: item ? item.replaceAll('_', ' ') : 'All statuses' }))}/>
      <ActionButton onClick={refresh} disabled={listing.loading}>Refresh</ActionButton>
    </div>
    {listing.error && <LabNotice>{listing.error}</LabNotice>}
    {listing.loading && listing.items.length === 0 ? <LabLoading label="Loading specimens"/> : listing.items.length === 0 ? <LabEmpty title="No specimens found" detail={accessionQuery ? `No specimen has a code containing “${accessionQuery}”.` : 'Specimens matching the selected filters will appear here.'} action={canCreate ? <ActionButton variant="primary" onClick={() => setDialog('create')}>Register specimen</ActionButton> : undefined}/> :
      <div className="lab-table-scroll"><table className="lab-table"><caption className="lab-visually-hidden">Laboratory specimens</caption><thead><tr><th>Code</th><th>Patient</th><th>Specimen type</th><th>Status</th><th>Collected / received</th><th>Actions</th></tr></thead><tbody>{listing.items.map((row) => <tr key={v(row, 'id')}>
        <td><SpecimenCode code={codeOf(row)}/></td><td><strong>{displayPatientName(row)}</strong><small>{v(row, 'mrn', 'medicalRecordNumber') || 'No MRN'}</small></td>
        <td>{v(row, 'specimenType', 'specimen_type')}<small>{v(row, 'labOrderId', 'lab_order_id') ? 'Linked order' : 'No order'}</small></td><td><StatusPill status={v(row, 'status')}/></td>
        <td><span>{formatLabDate(v(row, 'collectedAt', 'collected_at'))}</span><small>Received {formatLabDate(v(row, 'receivedAt', 'received_at'))}</small></td><td><ActionButton onClick={() => void openDetail(row)}>Open</ActionButton></td>
      </tr>)}</tbody></table></div>}
    <LabPagination page={page} total={listing.total} loading={listing.loading} onPageChange={setPage}/>
    {dialog === 'create' && <CreateSpecimenDialog token={token} permissions={permissions} onClose={() => setDialog(null)} onCreated={(row) => { setNotice(`Specimen registered with code ${codeOf(row)}.`); refresh(); void openDetail(row); }}/ >}
    {dialog === 'detail' && selected && <SpecimenDetail token={token} selected={selected} permissions={permissions} busy={busy} error={error} notice={notice} onClose={() => setDialog(null)} onAction={act}/ >}
  </section>;
}

/** Register a specimen. From a lab order ("Collect specimen") the patient and order are filled in
 *  and collection is recorded in the same step, so the tube code and label are ready at once. */
export function CreateSpecimenDialog({ token, permissions, onClose, onCreated, initialPatient = null, initialOrderId = '', collectNow = false }: { token: string; permissions: Set<string>; onClose: () => void; onCreated: (row: Row) => void; initialPatient?: PatientChoice | null; initialOrderId?: string; collectNow?: boolean }) {
  const [patient, setPatient] = useState<PatientChoice | null>(initialPatient);
  const [orderId, setOrderId] = useState(initialOrderId);
  const [specimenType, setSpecimenType] = useState('');
  const [otherType, setOtherType] = useState('');
  const [bodySite, setBodySite] = useState('');
  const [container, setContainer] = useState('');
  const [volume, setVolume] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const orders = useLabPage<Order>(token, patient && permissions.has('lab_orders.read') ? `/api/v1/lab-orders?patientId=${encodeURIComponent(patient.id)}&limit=100&offset=0` : '');
  const selectedOrder = orders.items.find((item) => item.id === orderId);
  const orderItems = useLabPage<Row>(token, orderId ? `/api/v1/lab-orders/${encodeURIComponent(orderId)}/items` : '');
  const orderTypes = [...new Set(orderItems.items.map((item) => v(item, 'specimenTypeSnapshot', 'specimen_type_snapshot')).filter(Boolean))];
  // The linked tests' specimen type is preselected when there is exactly one.
  const suggested = orderTypes.length === 1 ? (knownSpecimenType(orderTypes[0]) ?? 'Other') : '';
  const typeValue = specimenType || suggested;
  const otherValue = otherType || (suggested === 'Other' ? orderTypes[0] : '');

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError('');
    const resolvedType = typeValue === 'Other' ? otherValue.trim() : typeValue;
    if (!patient) { setError('Choose a patient.'); return; }
    if (!resolvedType) { setError(typeValue === 'Other' ? 'Type the specimen type.' : 'Choose the specimen type.'); return; }
    setBusy(true);
    try {
      const created = await labRequest<Row>(token, '/api/v1/specimens', { method: 'POST', body: JSON.stringify({
        patientId: patient.id, labOrderId: orderId || null, encounterId: selectedOrder ? fieldText(selectedOrder, 'encounterId', 'encounter_id') || null : null,
        specimenType: resolvedType, bodySite: bodySite.trim() || null,
        containerType: container.trim() || null, volume: volume.trim() || null,
      }) });
      if (!collectNow) { onCreated(created); return; }
      const id = v(created, 'id');
      await labRequest(token, `/api/v1/specimens/${encodeURIComponent(id)}/collect`, { method: 'POST', body: '{}' });
      onCreated(await labRequest<Row>(token, `/api/v1/specimens/${encodeURIComponent(id)}`));
    } catch (cause) { setError(formErrorText(cause)); }
    finally { setBusy(false); }
  }

  return <LaboratoryDialog title={collectNow ? 'Collect specimen' : 'Register specimen'} description={collectNow ? 'Check the specimen type, then click Collect. A short tube code is made at once; print the label and stick it on the tube.' : 'A short tube code is created automatically. Record collection next, then print the tube label.'} onClose={onClose} closeDisabled={busy}>
    <form className="lab-form" onSubmit={(event) => void submit(event)}>
      {error && <LabNotice>{error}</LabNotice>}
      {collectNow && patient ? <p className="lab-muted"><strong>{patient.label}</strong>{patient.mrn ? ` · ${patient.mrn}` : ''}{selectedOrder?.testNames ? ` · ${selectedOrder.testNames}` : ''}</p>
        : <PatientPicker token={token} value={patient} onChange={(value) => { setPatient(value); setOrderId(''); setSpecimenType(''); setOtherType(''); }}/>}
      {permissions.has('lab_orders.read') && !collectNow && <SelectField label="Linked order (optional)" value={orderId} onChange={(value) => { setOrderId(value); setSpecimenType(''); setOtherType(''); }} options={[{ value: '', label: 'No order selected' }, ...orders.items.filter((item) => !['cancelled'].includes(String(item.status))).map((item) => ({ value: item.id, label: `${item.testNames || item.id.slice(0, 8)} · ${item.status || 'order'}` }))]} disabled={!patient || orders.loading}/>}
      {orderId && orderItems.error && <LabNotice kind="error">{orderItems.error}</LabNotice>}
      <SelectField label="Specimen type" value={typeValue} onChange={(value) => { setSpecimenType(value); if (value !== 'Other') setOtherType(''); }} required
        options={[{ value: '', label: 'Choose…' }, ...SPECIMEN_TYPES.map((type) => ({ value: type, label: type })), { value: 'Other', label: 'Other (type it)' }]}/>
      {typeValue === 'Other' && <label className="lab-field"><span>Other specimen type <b className="lab-required">*</b></span><input value={otherValue} onChange={(event) => setOtherType(event.target.value)} required maxLength={100} placeholder="e.g. Bone marrow aspirate" autoFocus/></label>}
      {orderTypes.length > 1 && <p className="lab-muted">The linked tests need: {orderTypes.join(', ')}.</p>}
      <div className="lab-form-grid"><label className="lab-field"><span>Body site</span><input value={bodySite} onChange={(event) => setBodySite(event.target.value)} maxLength={200} placeholder="e.g. Left arm"/></label><label className="lab-field"><span>Container</span><input value={container} onChange={(event) => setContainer(event.target.value)} maxLength={100} placeholder="e.g. EDTA tube"/></label><label className="lab-field"><span>Volume</span><input value={volume} onChange={(event) => setVolume(event.target.value)} maxLength={100} placeholder="e.g. 3 mL"/></label></div>
      <div className="lab-dialog-actions"><ActionButton onClick={onClose} disabled={busy}>Close</ActionButton><ActionButton type="submit" variant="primary" disabled={busy || !patient}>{collectNow ? (busy ? 'Collecting…' : 'Collect') : (busy ? 'Registering…' : 'Register specimen')}</ActionButton></div>
    </form>
  </LaboratoryDialog>;
}

function Barcode({ value }: { value: string }) {
  const { bars, width } = code39Bars(value);
  return <svg className="lab-label-barcode" viewBox={`0 0 ${width} 40`} preserveAspectRatio="none" role="img" aria-label={`Barcode ${value}`}>
    {bars.map(([x, w]) => <rect key={x} x={x} y={0} width={w} height={40} fill="#000"/>)}
  </svg>;
}

/** Printable tube label; window.print() prints only this element (see .lab-print-label CSS). */
function TubeLabel({ row }: { row: Row }) {
  const code = codeOf(row);
  const when = v(row, 'collectedAt', 'collected_at') || v(row, 'createdAt', 'created_at');
  return <div className="lab-print-label" aria-label="Tube label preview">
    <div className="lab-label-top"><strong className="lab-label-code">{code}</strong><span>{v(row, 'specimenType', 'specimen_type')}</span></div>
    {code && <Barcode value={code}/>}
    <div className="lab-label-name">{displayPatientName(row)}</div>
    <div className="lab-label-meta"><span>{mrnText(row)}</span><span>{when ? formatLabDate(when) : ''}</span></div>
    {v(row, 'testNames', 'test_names') && <div className="lab-label-tests">{v(row, 'testNames', 'test_names')}</div>}
  </div>;
}

export function SpecimenDetail({ token, selected: initial, permissions, busy, error, notice, onClose, onAction }: { token: string; selected: Row; permissions: Set<string>; busy: boolean; error: string; notice: string; onClose: () => void; onAction: (action: string, body?: Row) => Promise<void> }) {
  const status = v(initial, 'status');
  const code = codeOf(initial);
  const transitions: Record<string, Array<{ action: string; permission: string }>> = {
    pending: [{ action: 'collect', permission: 'specimens.update' }, { action: 'reject', permission: 'specimens.reject' }],
    collected: [{ action: 'receive', permission: 'specimens.update' }, { action: 'reject', permission: 'specimens.reject' }],
    received: [{ action: 'process', permission: 'specimens.process' }, { action: 'reject', permission: 'specimens.reject' }],
    processing: [{ action: 'complete', permission: 'specimens.process' }, { action: 'reject', permission: 'specimens.reject' }],
  };
  const [rejectReason, setRejectReason] = useState('');
  const [showReject, setShowReject] = useState(false);
  const results = useLabPage<Row>(token, permissions.has('lab_results.read') ? `/api/v1/lab-results?specimenId=${encodeURIComponent(v(initial, 'id'))}&limit=50&offset=0` : '');
  const available = (transitions[status] ?? []).filter((item) => permissions.has(item.permission));
  const actionTitle: Record<string, string> = { collect: 'Record collection', receive: 'Receive specimen', process: 'Begin processing', complete: 'Mark processed' };
  return <LaboratoryDialog title="Specimen" description="Tube code, patient, workflow and results." size="wide" onClose={onClose} closeDisabled={busy}>
    {error && <LabNotice>{error}</LabNotice>}{notice && <LabNotice kind="success">{notice}</LabNotice>}
    <div className="lab-detail-heading lab-specimen-heading">
      <SpecimenCode code={code} size="lg"/>
      <div><p className="lab-specimen-patient">{displayPatientName(initial)}</p><p>{mrnText(initial)} · {v(initial, 'specimenType', 'specimen_type')}</p><StatusPill status={status}/></div>
      {code && <div className="lab-specimen-print"><ActionButton onClick={() => window.print()}>Print tube label</ActionButton></div>}
    </div>
    {code && <TubeLabel row={initial}/>}
    <dl className="lab-detail-grid"><div><dt>Tests</dt><dd>{v(initial, 'testNames', 'test_names') || (v(initial, 'labOrderId', 'lab_order_id') ? 'Linked laboratory order' : 'Not linked to an order')}</dd></div><div><dt>Body site</dt><dd>{v(initial, 'bodySite', 'body_site') || 'Not recorded'}</dd></div><div><dt>Container / volume</dt><dd>{[v(initial, 'containerType', 'container_type'), v(initial, 'volume')].filter(Boolean).join(' · ') || 'Not recorded'}</dd></div>
      <div><dt>Collected</dt><dd>{formatLabDate(v(initial, 'collectedAt', 'collected_at'))}<small>{v(initial, 'collectedByName', 'collectedByStaffName') || 'Collector not recorded'}</small></dd></div><div><dt>Received</dt><dd>{formatLabDate(v(initial, 'receivedAt', 'received_at'))}<small>{v(initial, 'receivedByName', 'receivedByStaffName') || 'Receiver not recorded'}</small></dd></div>
      <div><dt>Processing started</dt><dd>{formatLabDate(v(initial, 'processingAt', 'processing_at'))}</dd></div><div><dt>Processed</dt><dd>{formatLabDate(v(initial, 'processedAt', 'processed_at'))}</dd></div><div><dt>Rejection reason</dt><dd>{v(initial, 'rejectionReason', 'rejection_reason') || '—'}</dd></div></dl>
    <div className="lab-workflow-actions">{available.filter((item) => item.action !== 'reject').map((item) => <ActionButton key={item.action} variant="primary" disabled={busy} onClick={() => void onAction(item.action)}>{actionTitle[item.action]}</ActionButton>)}
      {available.some((item) => item.action === 'reject') && (showReject ? <div className="lab-inline-confirm"><label className="lab-field"><span>Rejection reason <b className="lab-required">*</b></span><textarea value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} rows={2} maxLength={2000}/></label><ActionButton variant="danger" disabled={busy || !rejectReason.trim()} onClick={() => void onAction('reject', { reason: rejectReason.trim() })}>Confirm rejection</ActionButton><ActionButton onClick={() => setShowReject(false)}>Keep specimen</ActionButton></div> : <ActionButton variant="danger" onClick={() => setShowReject(true)}>Reject specimen</ActionButton>)}
      {available.length === 0 && <p className="lab-muted">No workflow actions are available for this status and your current permissions.</p>}
    </div>
    {permissions.has('lab_results.read') && <section className="lab-specimen-results" aria-label="Results for this specimen">
      <h3>Results</h3>
      {results.loading ? <LabLoading label="Loading results"/> : results.error ? <LabNotice>{results.error}</LabNotice> : results.items.length === 0 ? <p className="lab-muted">No results recorded for this specimen yet.</p> :
        <ul>{results.items.map((result) => <li key={v(result, 'id')}><strong>{v(result, 'orderedTestName', 'testNames') || 'Result'}</strong> <StatusPill status={v(result, 'resultStatus')}/> <span>{v(result, 'resultText', 'conclusion')}</span> <small>{formatLabDate(v(result, 'resultedAt', 'createdAt'))}</small></li>)}</ul>}
    </section>}
  </LaboratoryDialog>;
}
