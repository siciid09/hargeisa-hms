'use client';

import { useHospitalContext } from '@/components/shell/hospital-shell';
import { HospitalLocationsManagement } from '@/components/modules/hospital-locations-management';

export default function LocationsPage() {
  const shell = useHospitalContext();
  if (!shell?.token) return null;
  return <HospitalLocationsManagement token={shell.token} />;
}
