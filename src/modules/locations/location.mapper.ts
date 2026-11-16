import type {
  Location,
} from './location.types';

export interface LocationRow {
  id: string;
  facility_id: string;
  department_id: string | null;
  parent_location_id: string | null;

  code: string | null;
  name: string;
  location_type: string;
  floor: string | null;

  active: boolean;

  metadata: Record<string, unknown>;

  created_at: string | Date;
  updated_at: string | Date;
}

export function mapLocationRowToDomain(
  row: LocationRow
): Location {
  return {
    id:
      row.id,

    facilityId:
      row.facility_id,

    departmentId:
      row.department_id,

    parentLocationId:
      row.parent_location_id,

    code:
      row.code,

    name:
      row.name,

    locationType:
      row.location_type,

    floor:
      row.floor,

    active:
      row.active,

    metadata:
      row.metadata ?? {},

    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : row.created_at,

    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : row.updated_at,
  };
}

export const mapLocationRowToLocation =
  mapLocationRowToDomain;