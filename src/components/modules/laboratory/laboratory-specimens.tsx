'use client';

import { useState } from 'react';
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
type Props = { token: string; permissions: Set<string>; initialStatus?: string };
type Order = Row & { id: string; patientId?: string; status?: string; testNames?: string };

const statuses = ['', 'pending', 'collected', 'received', 'processing', 'processed', 'rejected'];
const v = (row: Row, ...keys: string[]) => fieldText(row, ...keys);

export function LaboratorySpecimens({ token, permissions, initialStatus }: Props) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(initialStatus ?? '');
  const [patient, setPatient] = useState<PatientChoice | null>(null);
  const [accession, setAccession] = useState('');
  const accessionQuery = useDebouncedValue(accession.trim());
  const [dialog, setDialog] = useState<'create' | 'detail' | null>(null);
  const [selected, setSelected] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const params = new URLSearchParams({ limit: String(LAB_PAGE_SIZE), offset: String((page - 1) * LAB_PAGE_SIZE) });
  if (status) params.set('status', status);
  if (patient?.id) params.set('patientId', patient.id);
  if (accessionQuery) params.set('accessionNumber', accessionQuery);
  const listing = useLabPage<Row>(token, queryPath('/api/v1/specimens', params));
  const refresh = () => listing.refresh();

  async function act(action: string, body: Row = {}) {
    if (!selected) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await labRequest(token, `/api/v1/specimens/${encodeURIComponent(v(selected, 'id'))}/${action}`, { method: 'POST', body: JSON.stringify(body) });
      const updated = await labRequest<Row>(token, `/api/v1/specimens/${encodeURIComponent(v(selected, 'id'))}`);
      const actionLabel = action === 'complete' ? 'marked processed' : action === 'reject' ? 'rejected' : action === 'process' ? 'moved to processing' : action === 'collect' ? 'collection recorded' : 'received';
      setSelected(updated); setNotice(`Specimen ${actionLabel} successfully.`); refresh();
    } catch (cause) { setError(formErrorText(cause)); }
    finally { setBusy(false); }
  }

  const canCreate = permissions.has('specimens.create') && permissions.has('patients.read');
  return <section className="lab-section">
    <SectionHeading title="Specimens" description="Track accessioning, collection, receipt, processing, and rejection." action={canCreate ? <ActionButton variant="primary" onClick={() => { setDialog('create'); setError(''); }}>Register specimen</ActionButton> : undefined}/>
    {permissions.has('specimens.create') && !canCreate && <LabNotice kind="info">Specimen registration requires patient directory read access for patient selection.</LabNotice>}
    <div className="lab-toolbar">
      <label className="lab-field"><span>Accession number</span><input type="search" value={accession} onChange={(event) => { setAccession(event.target.value); setPage(1); }} placeholder="Search accession"/></label>
      <div className="lab-toolbar-picker"><PatientPicker token={token} value={patient} onChange={(value) => { setPatient(value); setPage(1); }} label="Patient filter" required={false}/></div>
      <SelectField label="Status" value={status} onChange={(value) => { setStatus(value); setPage(1); }} options={statuses.map((item) => ({ value: item, label: item ? item.replaceAll('_', ' ') : 'All statuses' }))}/>
      <ActionButton onClick={refresh} disabled={listing.loading}>Refresh</ActionButton>
    </div>
    {listing.error && <LabNotice>{listing.error}</LabNotice>}
    {listing.loading && listing.items.length === 0 ? <LabLoading label="Loading specimens"/> : listing.items.length === 0 ? <LabEmpty title="No specimens found" detail="Specimens matching the selected filters will appear here." action={canCreate ? <ActionButton variant="primary" onClick={() => setDialog('create')}>Register specimen</ActionButton> : undefined}/> :
      <div className="lab-table-scroll"><table className="lab-table"><caption className="lab-visually-hidden">Laboratory specimens</caption><thead><tr><th>Accession</th><th>Patient</th><th>Order</th><th>Specimen type</th><th>Status</th><th>Collected / received</th><th>Actions</th></tr></thead><tbody>{listing.items.map((row) => <tr key={v(row, 'id')}>
        <td><strong>{v(row, 'accessionNumber', 'accession_number') || 'Not assigned'}</strong></td><td><strong>{displayPatientName(row)}</strong><small>{v(row, 'mrn', 'medicalRecordNumber') || v(row, 'patientId', 'patient_id')}</small></td>
        <td><code>{v(row, 'labOrderId', 'lab_order_id') || 'Not linked'}</code></td><td>{v(row, 'specimenType', 'specimen_type')}</td><td><StatusPill status={v(row, 'status')}/></td>
        <td><span>{formatLabDate(v(row, 'collectedAt', 'collected_at'))}</span><small>Received {formatLabDate(v(row, 'receivedAt', 'received_at'))}</small></td><td><ActionButton onClick={() => { setSelected(row); setDialog('detail'); setError(''); setNotice(''); }}>Details</ActionButton></td>
      </tr>)}</tbody></table></div>}
    <LabPagination page={page} total={listing.total} loading={listing.loading} onPageChange={setPage}/>
    {dialog === 'create' && <CreateSpecimenDialog token={token} permissions={permissions} onClose={() => setDialog(null)} onCreated={(row) => { setDialog(null); setNotice(`Specimen registered${v(row, 'accessionNumber', 'accession_number') ? ` with accession ${v(row, 'accessionNumber', 'accession_number')}` : ''}.`); refresh(); }}/ >}
    {dialog === 'detail' && selected && <SpecimenDetail selected={selected} permissions={permissions} busy={busy} error={error} notice={notice} onClose={() => setDialog(null)} onAction={act}/ >}
  </section>;
}

function CreateSpecimenDialog({ token, permissions, onClose, onCreated }: { token: string; permissions: Set<string>; onClose: () => void; onCreated: (row: Row) => void }) {
  const [patient, setPatient] = useState<PatientChoice | null>(null);
  const [orderId, setOrderId] = useState('');
  const [specimenType, setSpecimenType] = useState('');
  const [customType, setCustomType] = useState('');
  const [accession, setAccession] = useState('');
  const [bodySite, setBodySite] = useState('');
  const [container, setContainer] = useState('');
  const [volume, setVolume] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const orders = useLabPage<Order>(token, patient && permissions.has('lab_orders.read') ? `/api/v1/lab-orders?patientId=${encodeURIComponent(patient.id)}&limit=100&offset=0` : '');
  const selectedOrder = orders.items.find((item) => item.id === orderId);
  const orderItems = useLabPage<Row>(token, orderId ? `/api/v1/lab-orders/${encodeURIComponent(orderId)}/items` : '');
  const typeChoices = [...new Set(orderItems.items.map((item) => v(item, 'specimenTypeSnapshot', 'specimen_type_snapshot')).filter(Boolean))];
  const selectedSpecimenType = specimenType || (typeChoices.length === 1 ? typeChoices[0] : '');

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError('');
    const resolvedType = typeChoices.length ? selectedSpecimenType : customType.trim();
    if (!patient) { setError('Choose a patient.'); return; }
    if (!resolvedType) { setError('Enter or select a specimen type.'); return; }
    setBusy(true);
    try {
      const created = await labRequest<Row>(token, '/api/v1/specimens', { method: 'POST', body: JSON.stringify({
        patientId: patient.id, labOrderId: orderId || null, encounterId: selectedOrder ? fieldText(selectedOrder, 'encounterId', 'encounter_id') || null : null,
        accessionNumber: accession.trim() || null, specimenType: resolvedType, bodySite: bodySite.trim() || null,
        containerType: container.trim() || null, volume: volume.trim() || null,
      }) });
      onCreated(created);
    } catch (cause) { setError(formErrorText(cause)); }
    finally { setBusy(false); }
  }

  return <LaboratoryDialog title="Register specimen" description="The specimen starts in pending status. Collection and receipt are recorded through workflow actions." onClose={onClose} closeDisabled={busy}>
    <form className="lab-form" onSubmit={(event) => void submit(event)}>
      {error && <LabNotice>{error}</LabNotice>}
      <PatientPicker token={token} value={patient} onChange={(value) => { setPatient(value); setOrderId(''); setSpecimenType(''); }}/>
      {permissions.has('lab_orders.read') && <SelectField label="Linked order (optional)" value={orderId} onChange={(value) => { setOrderId(value); setSpecimenType(''); }} options={[{ value: '', label: 'No order selected' }, ...orders.items.filter((item) => !['cancelled'].includes(String(item.status))).map((item) => ({ value: item.id, label: `${item.testNames || item.id.slice(0, 8)} · ${item.status || 'order'}` }))]} disabled={!patient || orders.loading}/>}
      {typeChoices.length ? <SelectField label="Specimen type" value={selectedSpecimenType} onChange={setSpecimenType} options={[{ value: '', label: 'Select a type from linked tests' }, ...typeChoices.map((type) => ({ value: type, label: type }))]} required/> : <label className="lab-field"><span>Specimen type <b className="lab-required">*</b></span><input value={customType} onChange={(event) => setCustomType(event.target.value)} required maxLength={100}/></label>}
      {orderId && orderItems.error && <LabNotice kind="error">{orderItems.error}</LabNotice>}
      <label className="lab-field"><span>Accession number (optional)</span><input value={accession} onChange={(event) => setAccession(event.target.value)} maxLength={100}/><small>This API does not generate an accession number. Enter one if your local workflow requires it.</small></label>
      <div className="lab-form-grid"><label className="lab-field"><span>Body site</span><input value={bodySite} onChange={(event) => setBodySite(event.target.value)} maxLength={200}/></label><label className="lab-field"><span>Container</span><input value={container} onChange={(event) => setContainer(event.target.value)} maxLength={100}/></label><label className="lab-field"><span>Volume</span><input value={volume} onChange={(event) => setVolume(event.target.value)} maxLength={100}/></label></div>
      <div className="lab-dialog-actions"><ActionButton onClick={onClose} disabled={busy}>Close</ActionButton><ActionButton type="submit" variant="primary" disabled={busy || !patient}>{busy ? 'Registering…' : 'Register specimen'}</ActionButton></div>
    </form>
  </LaboratoryDialog>;
}

function SpecimenDetail({ selected: initial, permissions, busy, error, notice, onClose, onAction }: { selected: Row; permissions: Set<string>; busy: boolean; error: string; notice: string; onClose: () => void; onAction: (action: string, body?: Row) => Promise<void> }) {
  const status = v(initial, 'status');
  const transitions: Record<string, Array<{ action: string; permission: string }>> = {
    pending: [{ action: 'collect', permission: 'specimens.update' }, { action: 'reject', permission: 'specimens.reject' }],
    collected: [{ action: 'receive', permission: 'specimens.update' }, { action: 'reject', permission: 'specimens.reject' }],
    received: [{ action: 'process', permission: 'specimens.process' }, { action: 'reject', permission: 'specimens.reject' }],
    processing: [{ action: 'complete', permission: 'specimens.process' }, { action: 'reject', permission: 'specimens.reject' }],
  };
  const [rejectReason, setRejectReason] = useState('');
  const [showReject, setShowReject] = useState(false);
  const available = (transitions[status] ?? []).filter((item) => permissions.has(item.permission));
  const actionTitle: Record<string, string> = { collect: 'Record collection', receive: 'Receive specimen', process: 'Begin processing', complete: 'Mark processed' };
  return <LaboratoryDialog title="Specimen detail" description="Current server state and permitted specimen workflow." size="wide" onClose={onClose} closeDisabled={busy}>
    {error && <LabNotice>{error}</LabNotice>}{notice && <LabNotice kind="success">{notice}</LabNotice>}
    <div className="lab-detail-heading"><div><StatusPill status={status}/><h3>{v(initial, 'accessionNumber', 'accession_number') || 'Accession not assigned'}</h3><p>{displayPatientName(initial)} · {v(initial, 'mrn', 'medicalRecordNumber') || v(initial, 'patientId', 'patient_id')}</p></div><code>{v(initial, 'id')}</code></div>
    <dl className="lab-detail-grid"><div><dt>Specimen type</dt><dd>{v(initial, 'specimenType', 'specimen_type')}</dd></div><div><dt>Order</dt><dd><code>{v(initial, 'labOrderId', 'lab_order_id') || 'Not linked'}</code></dd></div><div><dt>Body site</dt><dd>{v(initial, 'bodySite', 'body_site') || 'Not recorded'}</dd></div><div><dt>Container / volume</dt><dd>{[v(initial, 'containerType', 'container_type'), v(initial, 'volume')].filter(Boolean).join(' · ') || 'Not recorded'}</dd></div>
      <div><dt>Collected</dt><dd>{formatLabDate(v(initial, 'collectedAt', 'collected_at'))}<small>{v(initial, 'collectedByName', 'collectedByStaffId', 'collected_by_staff_id') || 'Collector not recorded'}</small></dd></div><div><dt>Received</dt><dd>{formatLabDate(v(initial, 'receivedAt', 'received_at'))}<small>{v(initial, 'receivedByName', 'receivedByStaffId', 'received_by_staff_id') || 'Receiver not recorded'}</small></dd></div>
      <div><dt>Processing started</dt><dd>{formatLabDate(v(initial, 'processingAt', 'processing_at'))}</dd></div><div><dt>Processed</dt><dd>{formatLabDate(v(initial, 'processedAt', 'processed_at'))}</dd></div><div><dt>Rejection reason</dt><dd>{v(initial, 'rejectionReason', 'rejection_reason') || '—'}</dd></div></dl>
    <div className="lab-workflow-actions">{available.filter((item) => item.action !== 'reject').map((item) => <ActionButton key={item.action} variant="primary" disabled={busy} onClick={() => void onAction(item.action)}>{actionTitle[item.action]}</ActionButton>)}
      {available.some((item) => item.action === 'reject') && (showReject ? <div className="lab-inline-confirm"><label className="lab-field"><span>Rejection reason <b className="lab-required">*</b></span><textarea value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} rows={2} maxLength={2000}/></label><ActionButton variant="danger" disabled={busy || !rejectReason.trim()} onClick={() => void onAction('reject', { reason: rejectReason.trim() })}>Confirm rejection</ActionButton><ActionButton onClick={() => setShowReject(false)}>Keep specimen</ActionButton></div> : <ActionButton variant="danger" onClick={() => setShowReject(true)}>Reject specimen</ActionButton>)}
      {available.length === 0 && <p className="lab-muted">No workflow actions are available for this status and your current permissions.</p>}
    </div>
  </LaboratoryDialog>;
}
