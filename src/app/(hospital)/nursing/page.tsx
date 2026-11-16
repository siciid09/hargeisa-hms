import { NursingWorkspace } from '@/components/modules/nursing/nursing-workspace';

export default async function NursingPage({ searchParams }: {
  searchParams: Promise<{ patientId?: string | string[] }>;
}) {
  const params = await searchParams;
  const patientId = Array.isArray(params.patientId) ? params.patientId[0] : params.patientId ?? '';
  return <NursingWorkspace initialPatientId={patientId}/>;
}
