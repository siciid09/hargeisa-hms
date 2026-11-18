'use client';

// One place that knows where each record opens, so reference numbers (MRN-, ADM-, ENC-, RX-,
// INV-, INC-, ...) and patient names are clickable everywhere they appear.
// (Owner feedback 2026-11-18: numbers opened their record in some places but not in others.)
import Link from 'next/link';
import { useEffect, type ReactNode } from 'react';

import { recordHref, type RecordKind } from '@/lib/record-href';

export { recordHref, type RecordKind };

const linkClass = 'font-medium text-blue-700 underline-offset-2 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-blue-600';

/** A reference number or name that opens its record; plain text when there is nothing to open. */
export function RecordLink({ kind, id, patientId, children, className }: { kind: RecordKind; id: string | null | undefined; patientId?: string | null; children: ReactNode; className?: string }) {
  const href = id ? recordHref(kind, id, { patientId }) : null;
  if (!href) return <>{children}</>;
  return <Link href={href} className={className ?? linkClass} onClick={(event) => event.stopPropagation()}>{children}</Link>;
}

/** Patient name (and MRN) opening the patient's record. */
export function PatientLink({ id, name, mrn, showMrn = true, className }: { id: string | null | undefined; name: string | null | undefined; mrn?: string | null; showMrn?: boolean; className?: string }) {
  const label = name?.trim() || 'Patient';
  return <>
    <RecordLink kind="patient" id={id} className={className}>{label}</RecordLink>
    {showMrn && mrn ? <> · <RecordLink kind="patient" id={id} className={className}>{mrn}</RecordLink></> : null}
  </>;
}

/** Reads `?open=<id>` (and optional other params) once on load, so links from other pages
 *  open the right record. Uses window.location to avoid a Suspense boundary on static pages. */
export function useOpenFromUrl(apply: (id: string, params: URLSearchParams) => void) {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('open');
    if (id && /^[0-9a-f-]{36}$/i.test(id)) apply(id, params);
    // Only on first load: later navigation inside the page is the page's own state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
