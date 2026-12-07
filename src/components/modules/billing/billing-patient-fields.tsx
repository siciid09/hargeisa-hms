'use client';

// Patient / visit / admission / clinical-work / invoice / payment pickers for the Billing forms.
// They render hidden inputs with the field names the Billing API already expects (patientId,
// encounterId, admissionId, sourceType, sourceId, invoiceId), so no one types record IDs.
import { useEffect, useState } from 'react';
import { patientFullName } from '@/lib/patient-name';
import { AdmissionSelect, BillableWorkSelect, BillingRecordSelect, PatientSearchField, VisitSelect, type PickedPatient } from '@/components/ui/record-pickers';

/** Pre-selects a patient chosen elsewhere in Billing (e.g. from the Accounts tab). */
function usePickedPatient(token: string, initialPatientId?: string) {
  const [picked, setPicked] = useState<PickedPatient | null>(null);
  const [loadedFor, setLoadedFor] = useState('');
  useEffect(() => {
    if (!initialPatientId || initialPatientId === loadedFor || !/^[0-9a-f-]{36}$/i.test(initialPatientId)) return;
    const c = new AbortController();
    fetch(`/api/v1/patients/${encodeURIComponent(initialPatientId)}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: c.signal })
      .then((r) => r.json()).then((b: { success?: boolean; data?: Record<string, unknown> }) => {
        const p = b.data; if (!b.success || !p) return;
        const name = patientFullName(p as Parameters<typeof patientFullName>[0], 'Patient');
        setPicked({ id: initialPatientId, name: String(name), mrn: (p.medical_record_number as string) ?? null, detail: String(p.medical_record_number ?? '') });
        setLoadedFor(initialPatientId);
      }).catch(() => undefined);
    return () => c.abort();
  }, [token, initialPatientId, loadedFor]);
  return [picked, setPicked] as const;
}

export function ChargeTargetFields({ token, initialPatientId }: { token: string; initialPatientId?: string }) {
  const [patient, setPatient] = usePickedPatient(token, initialPatientId);
  const [encounterId, setEncounterId] = useState('');
  return <>
    <PatientSearchField token={token} value={patient} onChange={(p) => { setPatient(p); setEncounterId(''); }} />
    <VisitSelect key={`v-${patient?.id ?? ''}`} token={token} patientId={patient?.id ?? null} value={encounterId} onChange={setEncounterId} />
    <AdmissionSelect key={`a-${patient?.id ?? ''}`} token={token} patientId={patient?.id ?? null} />
    <BillableWorkSelect key={`w-${patient?.id ?? ''}-${encounterId}`} token={token} patientId={patient?.id ?? null} encounterId={encounterId || null} />
  </>;
}

export function InvoiceTargetFields({ token, initialPatientId }: { token: string; initialPatientId?: string }) {
  const [patient, setPatient] = usePickedPatient(token, initialPatientId);
  return <>
    <PatientSearchField token={token} value={patient} onChange={setPatient} />
    <VisitSelect key={`v-${patient?.id ?? ''}`} token={token} patientId={patient?.id ?? null} />
  </>;
}

/** Payment form: patient search plus an optional open invoice of that patient. */
export function PaymentTargetFields({ token, initialPatientId, onPatient }: { token: string; initialPatientId?: string; onPatient?: (id: string) => void }) {
  const [patient, setPatient] = usePickedPatient(token, initialPatientId);
  return <>
    <PatientSearchField token={token} value={patient} onChange={(p) => { setPatient(p); onPatient?.(p?.id ?? ''); }} />
    <BillingRecordSelect key={`i-${patient?.id ?? ''}`} token={token} patientId={patient?.id ?? null} kind="invoices" name="invoiceId"
      label="Invoice this payment is for (allocation is a separate step)" filter={(r) => ['issued', 'partially_paid'].includes(String(r.status))} />
  </>;
}

/** Allocation on an invoice: choose one of the patient's completed payments. */
export function PaymentForInvoiceSelect({ token, patientId, value, onChange }: { token: string; patientId: string; value: string; onChange: (id: string) => void }) {
  return <BillingRecordSelect token={token} patientId={patientId} kind="payments" label="Payment to allocate" required value={value} onChange={(id) => onChange(id)}
    filter={(r) => String(r.status) === 'completed'} />;
}
