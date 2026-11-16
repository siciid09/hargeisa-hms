export type TransferDepartmentReference = {
  id: string;
  facilityId?: string | null;
};

export type TransferLocationReference = {
  id: string;
  facilityId?: string | null;
  departmentId?: string | null;
};

export type TransferBedReference = {
  id: string;
  facilityId?: string | null;
  locationId?: string | null;
  effectiveLocationId?: string | null;
};

export function resolveTransferSourceDepartmentId(
  encounterDepartmentId: string | null,
  sourceFacilityId: string,
  departments: readonly TransferDepartmentReference[]
): string | null {
  if (!encounterDepartmentId || !sourceFacilityId) return null;
  const department = departments.find((item) => item.id === encounterDepartmentId);
  return department?.facilityId === sourceFacilityId ? encounterDepartmentId : null;
}

export function resolveTransferDestinationFacilityId(
  selectedFacilityId: string,
  sourceFacilityId: string | null
): string | null {
  return selectedFacilityId || sourceFacilityId;
}

export function filterTransferDestinationDepartments<T extends TransferDepartmentReference>(
  departments: readonly T[],
  facilityId: string | null
): T[] {
  if (!facilityId) return [];
  return departments.filter((department) => department.facilityId === facilityId);
}

export function filterTransferDestinationLocations<T extends TransferLocationReference>(
  locations: readonly T[],
  facilityId: string | null,
  departmentId: string
): T[] {
  if (!facilityId) return [];
  return locations.filter((location) => location.facilityId === facilityId
    && (!departmentId || location.departmentId === null || location.departmentId === departmentId));
}

export function filterTransferDestinationBeds<T extends TransferBedReference>(
  beds: readonly T[],
  facilityId: string | null,
  departmentId: string,
  locationId: string,
  locations: readonly TransferLocationReference[]
): T[] {
  if (!facilityId) return [];
  return beds.filter((bed) => {
    if (bed.facilityId !== facilityId) return false;
    const bedLocationId = bed.effectiveLocationId ?? bed.locationId ?? null;
    if (!locationId && !departmentId) return true;
    if (!bedLocationId) return !locationId;
    const location = locations.find((item) => item.id === bedLocationId);
    if (!location || location.facilityId !== facilityId) return false;
    if (locationId && bedLocationId !== locationId) return false;
    return !departmentId || location.departmentId === null || location.departmentId === departmentId;
  });
}
