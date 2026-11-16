import { PharmacyWorkspace } from '@/components/modules/pharmacy-workspace';
import { PharmacyInventoryWorkspace } from '@/components/modules/pharmacy-inventory-workspace';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function one(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function PharmacyPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const requestedTab = one(params.tab);
  if (requestedTab === 'inventory') return <PharmacyInventoryWorkspace />;
  const recordType = one(params.recordType);
  const tab = requestedTab ?? (recordType === 'medicationRequest'
    ? 'orders'
    : recordType === 'medicationDispense'
      ? 'dispenses'
      : recordType === 'medicationAdministration'
        ? 'administrations'
        : 'catalog');

  return <PharmacyWorkspace
    initialTab={tab}
    initialPatientId={one(params.patientId) ?? ''}
    initialRecordId={one(params.recordId) ?? ''}
  />;
}
