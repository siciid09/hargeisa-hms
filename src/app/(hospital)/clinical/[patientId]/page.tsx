import { ClinicalPatientRecord } from '@/components/modules/clinical-patient-record';

export default async function ClinicalPatientPage({ params, searchParams }: {
  params: Promise<{ patientId: string }>;
  searchParams: Promise<{ encounterId?: string | string[] }>;
}) {
  const [{ patientId }, { encounterId }] = await Promise.all([params, searchParams]);
  const initialEncounterId = Array.isArray(encounterId) ? encounterId[0] || '' : encounterId || '';
  return <ClinicalPatientRecord
    key={`${patientId}:${initialEncounterId}`}
    patientId={patientId}
    initialEncounterId={initialEncounterId}
  />;
}
