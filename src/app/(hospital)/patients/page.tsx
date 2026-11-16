import { ModulePage } from '@/components/modules/module-page';

export default async function PatientsPage({ searchParams }: {
  searchParams: Promise<{ patientId?: string | string[]; edit?: string | string[]; returnToProfile?: string | string[] }>;
}) {
  const query = await searchParams;
  const patientId = Array.isArray(query.patientId) ? query.patientId[0] : query.patientId ?? '';
  const edit = Array.isArray(query.edit) ? query.edit[0] : query.edit ?? '';
  const returnToProfile = Array.isArray(query.returnToProfile) ? query.returnToProfile[0] : query.returnToProfile ?? '';
  return <ModulePage key={`${patientId}:${edit}:${returnToProfile}`} module="Patients"/>;
}
