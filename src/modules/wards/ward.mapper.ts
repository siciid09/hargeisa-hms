import type {
  Ward,
} from './ward.types';

export interface WardRow {
  id: string;
  facility_id: string;
  department_id: string | null;
  location_id: string | null;
  code: string;
  name: string;
  ward_type: string | null;
  sex_restriction: string | null;
  active: boolean;
}

export function mapWardRowToWard(
  row: WardRow
): Ward {
  return {
    id:
      row.id,

    facilityId:
      row.facility_id,

    departmentId:
      row.department_id,

    locationId:
      row.location_id,

    code:
      row.code,

    name:
      row.name,

    wardType:
      row.ward_type,

    sexRestriction:
      row.sex_restriction,

    active:
      row.active,
  };
}