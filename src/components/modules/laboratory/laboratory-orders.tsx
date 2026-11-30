'use client';

import { useCallback, useState, useEffect, useRef } from 'react';
import {
  LAB_PAGE_SIZE, asRecord, displayPatientName, fieldText, formatLabDate, labPage,
  labRequest, queryPath, useLabPage,
} from './laboratory-api';
import {
  ActionButton, LabEmpty, LabLoading, LabNotice, LabPagination, LaboratoryDialog,
  PatientPicker, SectionHeading, SelectField, StatusPill, TestMultiPicker,
  formErrorText,
} from './laboratory-shared';
import type { PatientChoice, TestChoice } from './laboratory-shared';
import { EnterOrderResults } from './laboratory-order-results';
import { CreateSpecimenDialog } from './laboratory-specimens';

type Row = Record<string, unknown>;
type Props = { token: string; permissions: Set<string>; initialStatus?: string; initialOrderId?: string; onSpecimenCollected?: (code: string) => void };
type ServiceRequest = { id: string; requestNumber?: string; serviceName?: string; status?: string; patientId?: string };
type Facility = { id: string; name: string; code?: string; active?: boolean };
type Encounter = { id: string; encounterNumber?: string; encounterType?: string; status?: string; facilityId?: string };
type CompletionReadiness = { canComplete: boolean; blockers: string[]; allItemsCancelled: boolean };

function object(value: unknown): Row { return asRecord(value); }
function value(row: Row, ...keys: string[]) { return fieldText(row, ...keys); }

export function LaboratoryOrders({ token, permissions, initialStatus, initialOrderId, onSpecimenCollected }: Props) {
  const [collecting, setCollecting] = useState<Row | null>(null);
  const [collectNotice, setCollectNotice] = useState('');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(initialStatus ?? '');
  const [patient, setPatient] = useState<PatientChoice | null>(null);
  const [dialog, setDialog] = useState<'create' | 'detail' | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<Row | null>(null);
  const [serviceRequest, setServiceRequest] = useState<Row | null>(null);
  const [items, setItems] = useState<Row[]>([]);
  const [linkedSpecimens, setLinkedSpecimens] = useState<Row[]>([]);
  const [linkedResults, setLinkedResults] = useState<Row[]>([]);
  const [completionReadiness, setCompletionReadiness] = useState<CompletionReadiness | null>(null);
  const [completionReadinessError, setCompletionReadinessError] = useState('');
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailsError, setDetailsError] = useState('');
  const [detailsNotice, setDetailsNotice] = useState('');
  const [entering, setEntering] = useState(false);
  const params = new URLSearchParams({ limit: String(LAB_PAGE_SIZE), offset: String((page - 1) * LAB_PAGE_SIZE) });
  if (patient?.id) params.set('patientId', patient.id);
  if (status) params.set('status', status);
  // The order API filters by IDs, not free text. Patient and status are server-side filters.
  const listing = useLabPage<Row>(token, queryPath('/api/v1/lab-orders', params));

  const refresh = () => listing.refresh();
  const openedInitial = useRef('');

  const loadDetail = useCallback(async (id: string) => {
    setSelectedId(id); setDialog('detail'); setDetailLoading(true); setDetailsError(''); setDetailsNotice(''); setEntering(false);
    setDetail(null); setServiceRequest(null); setItems([]); setLinkedSpecimens([]); setLinkedResults([]);
    setCompletionReadiness(null); setCompletionReadinessError('');
    try {
      const order = await labRequest<Row>(token, `/api/v1/lab-orders/${encodeURIComponent(id)}`);
      setDetail(order);
      const tasks: Promise<void>[] = [labRequest<unknown>(token, `/api/v1/lab-orders/${encodeURIComponent(id)}/items`).then((data) => {
        setItems(Array.isArray(data) ? data.map(object) : Array.isArray(object(data).items) ? (object(data).items as unknown[]).map(object) : []);
      })];
      const linkedRequestId = fieldText(order, 'serviceRequestId', 'service_request_id');
      if (permissions.has('service_requests.read') && linkedRequestId) tasks.push(labRequest<Row>(token, `/api/v1/service-requests/${encodeURIComponent(linkedRequestId)}`).then(setServiceRequest));
      if (permissions.has('specimens.read')) tasks.push(labPage<Row>(token, `/api/v1/specimens?labOrderId=${encodeURIComponent(id)}&limit=100&offset=0`).then((data) => setLinkedSpecimens(data.items)));
      if (permissions.has('lab_results.read')) tasks.push(labPage<Row>(token, `/api/v1/lab-results?labOrderId=${encodeURIComponent(id)}&limit=100&offset=0`).then((data) => setLinkedResults(data.items)));
      if (value(order, 'status') === 'in_progress') tasks.push(labRequest<CompletionReadiness>(token, `/api/v1/lab-orders/${encodeURIComponent(id)}/completion-readiness`).then(setCompletionReadiness).catch((cause) => {
        setCompletionReadinessError(formErrorText(cause));
      }));
      const settled = await Promise.allSettled(tasks);
      const failed = settled.find((result) => result.status === 'rejected') as PromiseRejectedResult | undefined;
      if (failed) setDetailsError(formErrorText(failed.reason));
    } catch (cause) { setDetailsError(formErrorText(cause)); }
    finally { setDetailLoading(false); }
  }, [permissions, token]);
  useEffect(() => {
    if (!initialOrderId || openedInitial.current === initialOrderId) return;
    openedInitial.current = initialOrderId;
    void loadDetail(initialOrderId);
  }, [initialOrderId, loadDetail]);

  async function action(name: string, body?: Row) {
    setDetailsError('');
    try {
      await labRequest(token, `/api/v1/lab-orders/${encodeURIComponent(selectedId)}/${name}`, { method: 'POST', body: JSON.stringify(body ?? {}) });
      await loadDetail(selectedId); refresh();
    } catch (cause) { setDetailsError(formErrorText(cause)); }
  }

  async function verifyAll() {
    setDetailsError('');
    try {
      const done = await labRequest<{ verified: number; waitingForCall: string[] }>(token, `/api/v1/lab-orders/${encodeURIComponent(selectedId)}/verify-results`, { method: 'POST', body: '{}' });
      await loadDetail(selectedId); refresh();
      setDetailsNotice(`${done.verified} ${done.verified === 1 ? 'result' : 'results'} verified.${done.waitingForCall.length ? ` Not verified: ${done.waitingForCall.join(', ')}. Record the critical call first (Results tab).` : ''}`);
    } catch (cause) { setDetailsError(formErrorText(cause)); }
  }

  async function cancelItem(itemId: string, reason: string) {
    setDetailsError('');
    try {
      await labRequest(token, `/api/v1/lab-orders/${encodeURIComponent(selectedId)}/items/${encodeURIComponent(itemId)}/cancel`, {
        method: 'POST', body: JSON.stringify({ reason }),
      });
      await loadDetail(selectedId); refresh();
    } catch (cause) { setDetailsError(formErrorText(cause)); throw cause; }
  }

  const canCreate = permissions.has('lab_orders.create') && permissions.has('patients.read') && permissions.has('lab_test_catalog.read');
  const canCollect = permissions.has('specimens.create') && permissions.has('specimens.update');
  const rows = listing.items;
  const selectedRow = rows.find((row) => value(row, 'id') === selectedId) ?? null;
  return <section className="lab-section">
    <SectionHeading title="Laboratory orders" description="Steps: 1. Order  2. Collect specimen (gives the tube code and label)  3. Enter results  4. Verify results." action={canCreate ? <ActionButton variant="primary" onClick={() => setDialog('create')}>Create order</ActionButton> : undefined}/>
    {permissions.has('lab_orders.create') && !canCreate && <LabNotice kind="info">Your role cannot create laboratory orders here. Ask an administrator.</LabNotice>}
    <div className="lab-toolbar">
      <div className="lab-toolbar-picker"><PatientPicker token={token} value={patient} onChange={(value) => { setPatient(value); setPage(1); }} label="Search/filter patient" required={false}/></div>
      <SelectField label="Status" value={status} onChange={(value) => { setStatus(value); setPage(1); }} options={[{ value: '', label: 'All statuses' }, ...['draft','submitted','in_progress','completed','cancelled'].map((item) => ({ value: item, label: item.replaceAll('_', ' ') }))]}/>
      <ActionButton onClick={refresh} disabled={listing.loading}>Refresh</ActionButton>
    </div>
    {listing.error && <LabNotice>{listing.error}</LabNotice>}
    {collectNotice && <LabNotice kind="success" onDismiss={() => setCollectNotice('')}>{collectNotice}</LabNotice>}
    {listing.loading && rows.length === 0 ? <LabLoading label="Loading laboratory orders"/>
      : rows.length === 0 ? <LabEmpty title="No orders found" detail="Orders that match these filters will appear here." action={canCreate ? <ActionButton variant="primary" onClick={() => setDialog('create')}>Create an order</ActionButton> : undefined}/>
        : <div className="lab-table-scroll"><table className="lab-table"><caption className="lab-visually-hidden">Laboratory orders</caption><thead><tr><th>Patient</th><th>Tests</th><th>Specimen</th><th>Visit</th><th>Ordered</th><th>Status</th><th>Actions</th></tr></thead><tbody>{rows.map((row) => <tr key={value(row, 'id')}>
          <td><strong>{displayPatientName(row)}</strong><small>{value(row, 'mrn', 'medicalRecordNumber') || 'No MRN'}</small></td>
          <td>{value(row, 'testNames', 'test_names') || 'Test details available in order'}</td>
          <td>{value(row, 'specimenCodes') ? <strong className="lab-specimen-code">{value(row, 'specimenCodes')}</strong>
            : canCollect && ['submitted', 'in_progress'].includes(value(row, 'status')) ? <ActionButton variant="primary" onClick={() => { setCollectNotice(''); setCollecting(row); }} aria-label={`Collect specimen for ${displayPatientName(row)}`}>Collect specimen</ActionButton>
            : value(row, 'status') === 'draft' ? <small>Not sent to the lab yet</small> : '—'}</td>
          <td>{value(row, 'encounterNumber', 'encounter_number') || '—'}{value(row, 'requestNumber', 'request_number') && <small>Request {value(row, 'requestNumber', 'request_number')}</small>}</td>
          <td>{formatLabDate(fieldText(row, 'orderedAt', 'ordered_at', 'createdAt', 'created_at'))}</td><td><StatusPill status={value(row, 'status')}/></td>
          <td><ActionButton onClick={() => void loadDetail(value(row, 'id'))}>Details</ActionButton></td>
        </tr>)}</tbody></table></div>}
    <LabPagination page={page} total={listing.total} loading={listing.loading} onPageChange={setPage}/>
    {collecting && <CreateSpecimenDialog token={token} permissions={permissions} collectNow initialOrderId={value(collecting, 'id')}
      initialPatient={{ id: value(collecting, 'patientId', 'patient_id'), label: displayPatientName(collecting), mrn: value(collecting, 'mrn') }}
      onClose={() => setCollecting(null)}
      onCreated={(specimen) => { const code = value(specimen, 'accessionNumber', 'accession_number'); setCollecting(null); refresh(); setCollectNotice(`Specimen collected. Tube code ${code}. Print the label on the specimen.`); if (code) onSpecimenCollected?.(code); }}/>}
    {dialog === 'create' && <CreateOrderDialog token={token} permissions={permissions} onClose={() => setDialog(null)} onCreated={(id) => { setDialog(null); refresh(); if (id) void loadDetail(id); }}/ >}
    {dialog === 'detail' && <LaboratoryDialog title="Laboratory order" description="Tests, specimen and results of this order." size="wide" onClose={() => setDialog(null)}>
      {detailsError && <LabNotice>{detailsError}</LabNotice>}{detailsNotice && <LabNotice kind="success">{detailsNotice}</LabNotice>}{detailLoading && !detail ? <LabLoading label="Loading order detail"/> : detail && <>
        <div className="lab-detail-heading"><div><StatusPill status={value(detail, 'status')}/><h3>{displayPatientName(selectedRow ?? detail)}</h3><p>{value(detail, 'mrn', 'medicalRecordNumber') || (selectedRow && value(selectedRow, 'mrn')) || 'No MRN'}</p></div><span>Ordered {formatLabDate(fieldText(detail, 'orderedAt', 'ordered_at'))}</span></div>
        <dl className="lab-detail-grid"><div><dt>Patient</dt><dd>{selectedRow ? `${displayPatientName(selectedRow)}${value(selectedRow, 'mrn') ? ` · ${value(selectedRow, 'mrn')}` : ''}` : 'Patient on file'}</dd></div><div><dt>Requested by</dt><dd>{value(detail, 'requestedByName') || 'Not recorded'}</dd></div><div><dt>Request</dt><dd>{(selectedRow && value(selectedRow, 'requestNumber')) || (serviceRequest && value(serviceRequest, 'requestNumber', 'request_number')) || (value(detail, 'serviceRequestId', 'service_request_id') ? 'Linked request' : 'Not linked')}</dd></div><div><dt>Visit</dt><dd>{value(detail, 'encounterNumber') || (selectedRow && value(selectedRow, 'encounterNumber')) || 'No open visit when ordered'}</dd></div><div><dt>Instructions</dt><dd>{value(detail, 'instructions') || 'None recorded'}</dd></div><div><dt>Specimen required</dt><dd>{fieldText(detail, 'specimenRequired', 'specimen_required') === 'true' ? 'Yes' : 'No'}</dd></div><div><dt>Submitted</dt><dd>{formatLabDate(fieldText(detail, 'submittedAt', 'submitted_at'))}</dd></div><div><dt>Completed / cancelled</dt><dd>{formatLabDate(fieldText(detail, 'completedAt', 'completed_at') || fieldText(detail, 'cancelledAt', 'cancelled_at'))}</dd></div></dl>
        {serviceRequest && <section className="lab-request-context"><h3 className="lab-subheading">Request context</h3><dl className="lab-detail-grid"><div><dt>Requested service</dt><dd>{value(serviceRequest, 'serviceName', 'service_name') || 'Laboratory request'}</dd></div><div><dt>Request type / status</dt><dd>{[value(serviceRequest, 'requestType', 'request_type'), value(serviceRequest, 'status')].filter(Boolean).join(' · ') || '—'}</dd></div><div><dt>Priority</dt><dd>{value(serviceRequest, 'priority') || 'Not specified'}</dd></div><div><dt>Request number</dt><dd>{value(serviceRequest, 'requestNumber', 'request_number') || '—'}</dd></div><div><dt>Requested by</dt><dd>{value(serviceRequest, 'requestedByStaffName') || value(detail, 'requestedByName') || 'Not recorded'}</dd></div><div><dt>Reason / clinical context</dt><dd>{value(serviceRequest, 'reason', 'clinicalInformation', 'clinical_information') || 'No reason recorded'}</dd></div></dl></section>}
        <h3 className="lab-subheading">Ordered tests</h3>{value(detail, 'status') === 'in_progress' && permissions.has('lab_orders.cancel') && <div className="lab-item-cancellations">{items.filter((item) => value(item, 'status') !== 'cancelled').map((item) => <div key={value(item, 'id')}><span>{value(item, 'testNameSnapshot', 'test_name_snapshot') || 'Test'}</span><ItemCancellationControl itemName={value(item, 'testNameSnapshot', 'test_name_snapshot') || 'test'} busy={detailLoading} onCancel={(reason) => cancelItem(value(item, 'id'), reason)}/></div>)}</div>}{items.length ? <div className="lab-table-scroll"><table className="lab-table"><thead><tr><th>Test</th><th>Specimen</th><th>Unit</th><th>Status</th></tr></thead><tbody>{items.map((item) => <tr key={value(item, 'id')}><td><strong>{value(item, 'testNameSnapshot', 'test_name_snapshot', 'testName', 'test_name')}</strong><small>{value(item, 'testCodeSnapshot', 'test_code_snapshot')}</small></td><td>{value(item, 'specimenTypeSnapshot', 'specimen_type_snapshot') || 'Not specified'}</td><td>{value(item, 'unitSnapshot', 'unit_snapshot') || '—'}</td><td><StatusPill status={value(item, 'status')}/></td></tr>)}</tbody></table></div> : <p className="lab-muted">No order items were returned.</p>}
        {value(detail, 'status') === 'in_progress' && <section className="lab-completion-readiness" aria-live="polite">{detailLoading && !completionReadiness && !completionReadinessError && <LabNotice kind="info">Checking whether every test is finished.</LabNotice>}{completionReadinessError && <LabNotice>The order could not be checked: {completionReadinessError} Try again before completing it.</LabNotice>}{completionReadiness?.blockers.length ? <LabNotice><strong>The order cannot be completed yet:</strong><ul>{completionReadiness.blockers.map((blocker, index) => <li key={`${index}-${blocker}`}>{blocker}</li>)}</ul></LabNotice> : null}{completionReadiness?.canComplete && <LabNotice kind="info">All active tests have a final verified result and any required processed specimen. The order is ready for an authorized Laboratory Verifier to complete.</LabNotice>}{!permissions.has('lab_orders.complete') && <LabNotice kind="info">A laboratory verifier completes the order.</LabNotice>}</section>}{permissions.has('specimens.read') && <><h3 className="lab-subheading">Specimens</h3>{linkedSpecimens.length ? linkedSpecimens.map((row) => <div className="lab-linked-row" key={value(row, 'id')}><span><strong>{value(row, 'accessionNumber', 'accession_number') || '—'}</strong><small>{value(row, 'specimenType', 'specimen_type')}</small></span><StatusPill status={value(row, 'status')}/></div>) : <p className="lab-muted">No specimen collected yet. Use “Collect specimen” in the orders list.</p>}</>}
        {(() => {
          const open = items.filter((item) => value(item, 'status') !== 'cancelled' && !linkedResults.some((r) => value(r, 'labOrderItemId', 'lab_order_item_id') === value(item, 'id') && value(r, 'resultStatus', 'result_status') !== 'cancelled'));
          const mayEnter = ['lab_results.create', 'lab_result_items.create', 'lab_results.update'].every((p) => permissions.has(p)) && ['submitted', 'in_progress'].includes(value(detail, 'status')) && open.length > 0;
          const toVerify = linkedResults.filter((r) => value(r, 'resultStatus', 'result_status') === 'preliminary').length;
          return <>
            {entering && mayEnter ? <EnterOrderResults token={token} orderId={selectedId} items={open} onCancel={() => setEntering(false)} onSaved={(message) => { void loadDetail(selectedId).then(() => setDetailsNotice(message)); refresh(); }}/>
              : <div className="lab-workflow-actions">{mayEnter && <ActionButton variant="primary" disabled={detailLoading} onClick={() => setEntering(true)}>Enter results for this order</ActionButton>}
                {toVerify > 0 && permissions.has('lab_results.verify') && <ActionButton variant="primary" disabled={detailLoading} onClick={() => void verifyAll()}>{`Verify ${toVerify} ${toVerify === 1 ? 'result' : 'results'}`}</ActionButton>}</div>}
          </>;
        })()}
        {permissions.has('lab_results.read') && <><h3 className="lab-subheading">Results</h3>{linkedResults.length ? linkedResults.map((row) => <div className="lab-linked-row" key={value(row, 'id')}><span><strong>{value(row, 'orderedTestName', 'ordered_test_name') || 'Test not recorded'}</strong>{value(row, 'valuesSummary') && <b> {value(row, 'valuesSummary')}</b>}<small>{formatLabDate(fieldText(row, 'resultedAt', 'resulted_at', 'createdAt', 'created_at'))}</small></span><StatusPill status={value(row, 'resultStatus', 'result_status')} critical={fieldText(row, 'criticalResult', 'critical_result') === 'true'}/></div>) : <p className="lab-muted">No results linked.</p>}</>}
        {value(detail, 'status') === 'draft' && permissions.has('lab_orders.update') && <DraftOrderTools token={token} orderId={selectedId} currentInstructions={value(detail, 'instructions')} specimenRequired={fieldText(detail, 'specimenRequired', 'specimen_required') === 'true'} existingTestIds={items.map((item) => value(item, 'testId', 'test_id'))} canBrowseTests={permissions.has('lab_test_catalog.read')} onSaved={() => void loadDetail(selectedId)}/>}
        <OrderActions status={value(detail, 'status')} permissions={permissions} busy={detailLoading} completionReady={Boolean(completionReadiness?.canComplete) && !completionReadinessError} onAction={action}/>
      </>}
    </LaboratoryDialog>}
  </section>;
}

function CreateOrderDialog({ token, permissions, onClose, onCreated }: { token: string; permissions: Set<string>; onClose: () => void; onCreated: (id: string) => void }) {
  const [patient, setPatient] = useState<PatientChoice | null>(null);
  const [tests, setTests] = useState<TestChoice[]>([]);
  const [encounterId, setEncounterId] = useState('');
  const [requestId, setRequestId] = useState('');
  const [facilityId, setFacilityId] = useState('');
  const [specimenRequired, setSpecimenRequired] = useState(true);
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [createdRequestId, setCreatedRequestId] = useState('');
  const requestParams = new URLSearchParams({ requestType: 'laboratory', limit: '100', offset: '0' });
  if (patient?.id) requestParams.set('patientId', patient.id);
  const existingRequests = useLabPage<ServiceRequest>(token, permissions.has('service_requests.read') && patient ? queryPath('/api/v1/service-requests', requestParams) : '');
  const facilityPage = useLabPage<Facility>(token, permissions.has('facilities.read') && permissions.has('service_requests.create') ? '/api/v1/facilities?active=true&page=1&limit=100' : '');
  const encounterPath = patient && permissions.has('encounters.read') ? `/api/v1/encounters?patientId=${encodeURIComponent(patient.id)}&page=1&limit=50` : '';
  const encounterPage = useLabPage<Encounter>(token, encounterPath);
  const encounters = encounterPage.items;
  const facilities = facilityPage.items;
  // The patient's open visit and its facility are chosen for you (fix notes 2026-11-24 E18).
  const openVisit = encounters.find((item) => item.status === 'in_progress' || item.status === 'planned');
  useEffect(() => {
    if (!openVisit) return;
    const timer = window.setTimeout(() => { setEncounterId((current) => current || openVisit.id); if (openVisit.facilityId) setFacilityId((current) => current || openVisit.facilityId || ''); }, 0);
    return () => window.clearTimeout(timer);
  }, [openVisit]);
  useEffect(() => {
    if (facilities.length !== 1) return;
    const timer = window.setTimeout(() => setFacilityId((current) => current || facilities[0].id), 0);
    return () => window.clearTimeout(timer);
  }, [facilities]);

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError('');
    if (!patient) { setError('Choose a patient.'); return; }
    if (!tests.length) { setError('Select at least one active laboratory test.'); return; }
    if (new Set(tests.map((test) => test.id)).size !== tests.length) { setError('Remove duplicate tests before creating the order.'); return; }
    setBusy(true);
    try {
      // Use the open visit and its facility even if the form has not filled them in yet.
      const visitId = encounterId || openVisit?.id || '';
      const facility = facilityId || openVisit?.facilityId || (facilities.length === 1 ? facilities[0].id : '');
      let serviceRequestId = requestId || createdRequestId;
      if (!serviceRequestId) {
        if (!permissions.has('service_requests.create')) throw new Error('You cannot create laboratory orders.');
        if (!facility) throw new Error('Choose the facility.');
        const request = await labRequest<Row>(token, '/api/v1/service-requests', { method: 'POST', body: JSON.stringify({
          facilityId: facility, patientId: patient.id, encounterId: visitId || null, requestType: 'laboratory', category: 'laboratory',
          serviceName: tests.map((test) => `${test.code} ${test.name}`).join(', ').slice(0, 255), status: 'active', intent: 'order',
          reason: instructions.trim() || null,
        }) });
        serviceRequestId = value(request, 'id');
        setCreatedRequestId(serviceRequestId);
        if (!serviceRequestId) throw new Error('The service request was saved, but its ID was not returned. Refresh service requests before continuing.');
      }
      const order = await labRequest<Row>(token, '/api/v1/lab-orders', { method: 'POST', body: JSON.stringify({
        serviceRequestId, patientId: patient.id, encounterId: visitId || null,
        testIds: tests.map((test) => test.id), specimenRequired, instructions: instructions.trim() || null,
      }) });
      onCreated(value(order, 'id'));
    } catch (cause) { setError(formErrorText(cause)); }
    finally { setBusy(false); }
  }

  return <LaboratoryDialog title="Create laboratory order" description="Choose the patient and the tests." size="wide" onClose={onClose} closeDisabled={busy}>
    <form onSubmit={(event) => void submit(event)} className="lab-form">
      {error && <LabNotice>{error}{createdRequestId && ' The request was saved. Press Create order again to finish.'}</LabNotice>}
      <PatientPicker token={token} value={patient} onChange={(value) => { setPatient(value); setRequestId(''); setCreatedRequestId(''); setEncounterId(''); }}/>
      {encounterPage.error && <LabNotice>{encounterPage.error}</LabNotice>}{facilityPage.error && !requestId && <LabNotice>{facilityPage.error}</LabNotice>}
      {permissions.has('encounters.read') && <SelectField label="Visit" value={encounterId} onChange={setEncounterId} options={[{ value: '', label: 'No visit' }, ...encounters.map((item) => ({ value: item.id, label: `${item.encounterNumber || 'Visit'} · ${item.encounterType || item.status || 'visit'}` }))]} disabled={!patient || !encounters.length}/>}
      {permissions.has('service_requests.read') && patient && existingRequests.items.length > 0 && <SelectField label="Waiting lab request (optional)" value={requestId} onChange={(value) => { setRequestId(value); if (value) setCreatedRequestId(''); }} options={[{ value: '', label: 'None, new order' }, ...existingRequests.items.map((item) => ({ value: item.id, label: `${item.requestNumber || 'Request'} · ${item.serviceName || 'Laboratory request'} (${item.status || 'active'})` }))]} disabled={existingRequests.loading}/>}
      {!requestId && !createdRequestId && permissions.has('service_requests.create') && !(openVisit?.facilityId) && facilities.length !== 1 && <SelectField label="Facility" value={facilityId} onChange={setFacilityId} options={[{ value: '', label: 'Select facility' }, ...facilities.map((item) => ({ value: item.id, label: `${item.name}${item.code ? ` · ${item.code}` : ''}` }))]} disabled={facilityPage.loading} required/>}
      {!permissions.has('service_requests.read') && !permissions.has('service_requests.create') && <LabNotice kind="info">You cannot create laboratory orders.</LabNotice>}
      <TestMultiPicker token={token} selected={tests} onChange={setTests}/>
      <div className="lab-form-grid"><label className="lab-field"><span>Order instructions</span><textarea value={instructions} onChange={(event) => setInstructions(event.target.value)} rows={3} maxLength={4000}/></label><label className="lab-checkbox"><input type="checkbox" checked={specimenRequired} onChange={(event) => setSpecimenRequired(event.target.checked)}/> Specimen required</label></div>
      {error && <LabNotice>{error}</LabNotice>}
      <div className="lab-dialog-actions"><ActionButton onClick={onClose} disabled={busy}>Close</ActionButton><ActionButton type="submit" variant="primary" disabled={busy || encounterPage.loading || tests.length === 0 || !patient || (!requestId && !createdRequestId && !permissions.has('service_requests.create'))}>{busy ? 'Creating…' : 'Create order'}</ActionButton></div>
    </form>
  </LaboratoryDialog>;
}

function DraftOrderTools({ token, orderId, currentInstructions, specimenRequired, existingTestIds, canBrowseTests, onSaved }: { token: string; orderId: string; currentInstructions: string; specimenRequired: boolean; existingTestIds: string[]; canBrowseTests: boolean; onSaved: () => void }) {
  const [instructions, setInstructions] = useState(currentInstructions);
  const [requiresSpecimen, setRequiresSpecimen] = useState(specimenRequired);
  const [tests, setTests] = useState<TestChoice[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const existing = new Set(existingTestIds);
  const additions = tests.filter((test) => !existing.has(test.id));
  async function save() {
    setBusy(true); setError('');
    try {
      if (instructions !== currentInstructions || requiresSpecimen !== specimenRequired) {
        await labRequest(token, `/api/v1/lab-orders/${encodeURIComponent(orderId)}`, { method: 'PATCH', body: JSON.stringify({ instructions: instructions.trim() || null, specimenRequired: requiresSpecimen }) });
      }
      if (additions.length) await labRequest(token, `/api/v1/lab-orders/${encodeURIComponent(orderId)}/items`, { method: 'POST', body: JSON.stringify({ testIds: additions.map((test) => test.id) }) });
      onSaved();
    } catch (cause) { setError(formErrorText(cause)); }
    finally { setBusy(false); }
  }
  return <section className="lab-draft-tools"><h3 className="lab-subheading">Edit draft order</h3>{error && <LabNotice>{error}</LabNotice>}
    {canBrowseTests ? <><TestMultiPicker token={token} selected={tests} onChange={setTests}/><p className="lab-muted">Existing tests cannot be duplicated. New tests are appended only when saved.</p></> : <p className="lab-muted">You cannot add tests. You can still change the instructions.</p>}
    <label className="lab-field"><span>Instructions</span><textarea value={instructions} onChange={(event) => setInstructions(event.target.value)} rows={2}/></label>
    <label className="lab-checkbox"><input type="checkbox" checked={requiresSpecimen} onChange={(event) => setRequiresSpecimen(event.target.checked)}/> Specimen required</label>
    <ActionButton variant="primary" onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save draft changes'}</ActionButton>
  </section>;
}

function OrderActions({ status, permissions, busy, completionReady, onAction }: { status: string; permissions: Set<string>; busy: boolean; completionReady: boolean; onAction: (name: string, body?: Row) => Promise<void> }) {
  const [cancelReason, setCancelReason] = useState('');
  const [showCancel, setShowCancel] = useState(false);
  const normalized = status === 'ordered' ? 'submitted' : status;
  const actions: Array<{ name: string; permission: string }> = normalized === 'draft' ? [{ name: 'submit', permission: 'lab_orders.submit' }] : [];
  if (normalized === 'submitted') actions.push({ name: 'start', permission: 'lab_orders.update' });
  if (normalized === 'in_progress') actions.push({ name: 'complete', permission: 'lab_orders.complete' });
  const canCancel = ['draft', 'submitted', 'in_progress'].includes(normalized) && permissions.has('lab_orders.cancel');
  const allowed = actions.filter((action) => permissions.has(action.permission));
  return <div className="lab-workflow-actions">{allowed.map((action) => <ActionButton key={action.name} variant="primary" disabled={busy || (action.name === 'complete' && !completionReady)} onClick={() => void onAction(action.name)}>{action.name === 'submit' ? 'Submit order' : action.name === 'start' ? 'Start work' : 'Complete order'}</ActionButton>)}
    {canCancel && (showCancel ? <div className="lab-inline-confirm"><label className="lab-field"><span>Cancellation reason</span><input value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} maxLength={1000}/></label><ActionButton variant="danger" disabled={busy || !cancelReason.trim()} onClick={() => void onAction('cancel', { reason: cancelReason.trim() })}>Confirm cancellation</ActionButton><ActionButton onClick={() => setShowCancel(false)}>Keep order</ActionButton></div> : <ActionButton variant="danger" onClick={() => setShowCancel(true)}>Cancel order</ActionButton>)}
    {allowed.length === 0 && !canCancel && <p className="lab-muted">Nothing to do here for this status.</p>}
  </div>;
}

function ItemCancellationControl({ itemName, busy, onCancel }: { itemName: string; busy: boolean; onCancel: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  async function submit() {
    if (!reason.trim()) return;
    setSaving(true);
    try { await onCancel(reason.trim()); setReason(''); setShowForm(false); }
    catch { return; }
    finally { setSaving(false); }
  }
  if (!showForm) return <ActionButton variant="danger" disabled={busy} onClick={() => setShowForm(true)}>Cancel test</ActionButton>;
  return <div className="lab-inline-confirm"><label className="lab-field"><span>Reason for cancelling {itemName}</span><input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={2000} required/></label><ActionButton variant="danger" disabled={busy || saving || !reason.trim()} onClick={() => void submit()}>{saving ? 'Cancelling...' : 'Confirm test cancellation'}</ActionButton><ActionButton disabled={saving} onClick={() => setShowForm(false)}>Keep test</ActionButton></div>;
}
