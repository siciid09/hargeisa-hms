import type {
  OperatingTheatre,
  OperatingTheatreRow,
} from './operating-theatre.types';

function mapDateTime(
  value: Date | string | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

export function mapOperatingTheatreRowToDomain(
  row: OperatingTheatreRow
): OperatingTheatre {
  const createdAt =
    mapDateTime(row.created_at);

  const updatedAt =
    mapDateTime(row.updated_at);

  if (!createdAt) {
    throw new Error(
      'Operating theatre is missing created_at.'
    );
  }

  if (!updatedAt) {
    throw new Error(
      'Operating theatre is missing updated_at.'
    );
  }

  return {
    id: row.id,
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
      'theatre',
    floor:
      row.floor,
    active:
      row.active,
    metadata:
      row.metadata ?? {},
    createdAt,
    updatedAt,
  };
}