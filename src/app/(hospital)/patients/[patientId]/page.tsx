import { PatientProfile } from '@/components/modules/patient-profile';

export default async function PatientProfilePage({ params, searchParams }: {
  params: Promise<{ patientId: string }>;
  searchParams: Promise<{ updated?: string | string[] }>;
}) {
  const [{ patientId }, { updated }] = await Promise.all([params, searchParams]);
  return <PatientProfile key={`${patientId}:${Array.isArray(updated) ? updated[0] : updated ?? ''}`} patientId={patientId} />;
}
