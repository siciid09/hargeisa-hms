// Where each record opens (kept free of React/Next so it can be unit-tested).
export type RecordKind =
  | 'patient' | 'clinical' | 'admission' | 'encounter' | 'staff'
  | 'incident' | 'referral' | 'transfer' | 'procedure' | 'pregnancy' | 'care-plan' | 'handover'
  | 'prescription' | 'lab-order' | 'invoice' | 'surgery' | 'transport' | 'payment';

/** URL that opens a record. List pages open `?open=<id>` on load (see useOpenFromUrl). */
export function recordHref(kind: RecordKind, id: string, opts: { patientId?: string | null } = {}): string | null {
  if (!id) return null;
  const e = encodeURIComponent(id);
  switch (kind) {
    case 'patient': return `/patients/${e}`;
    case 'clinical': return `/clinical/${e}`;
    case 'admission': return `/admissions/${e}`;
    case 'encounter': return opts.patientId ? `/clinical/${encodeURIComponent(opts.patientId)}` : null;
    case 'staff': return `/staff/${e}`;
    case 'incident': return `/incidents?open=${e}`;
    case 'referral': return `/referrals?open=${e}`;
    case 'transfer': return `/patient-transfers?open=${e}`;
    case 'procedure': return `/procedures?open=${e}`;
    case 'pregnancy': return `/maternity?open=${e}`;
    case 'care-plan': return `/care-plans?open=${e}`;
    case 'handover': return `/clinical-handovers?open=${e}`;
    case 'prescription': return `/pharmacy?open=${e}`;
    case 'lab-order': return `/laboratory?open=${e}`;
    case 'invoice': return `/billing?open=${e}`;
    case 'surgery': return `/surgery?open=${e}`; // surgery request (case) or theatre session
    case 'transport': return `/transport?open=${e}`; // transport request or trip
    case 'payment': return `/billing/receipts/${e}`; // the payment's receipt
  }
}
