import type {
  Bed,
} from './bed.types';

export interface BedRow {
  id: string;
  ward_id: string;
  room_id: string | null;
  location_id: string | null;
  effective_location_id?: string | null;
  bed_number: string;
  bed_type: string | null;
  operational_status: string;
  active: boolean;
  metadata: Record<string, unknown>;
  facility_id?: string | null;
  facility_name?: string | null;
  ward_name?: string | null;
  room_number?: string | null;
  location_name?: string | null;
}

export function mapBedRowToBed(
  row: BedRow
): Bed {
  return {
    id:
      row.id,

    wardId:
      row.ward_id,

    roomId:
      row.room_id,

    locationId:
      row.location_id,

    effectiveLocationId:
      row.effective_location_id ?? row.location_id,

    bedNumber:
      row.bed_number,

    bedType:
      row.bed_type,

    operationalStatus:
      row.operational_status,

    active:
      row.active,

    metadata:
      row.metadata ?? {},
    facilityId: row.facility_id ?? null,
    facilityName: row.facility_name ?? null,
    wardName: row.ward_name ?? null,
    roomNumber: row.room_number ?? null,
    locationName: row.location_name ?? null,
  };
}
