import type {
  BloodCrossmatch,
  BloodCrossmatchRow,
} from './blood-crossmatch.types';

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

export function mapBloodCrossmatchRowToDomain(
  row: BloodCrossmatchRow
): BloodCrossmatch {
  return {
    id: row.id,
    bloodRequestId:
      row.blood_request_id,
    bloodUnitId:
      row.blood_unit_id,
    testedByStaffId:
      row.tested_by_staff_id,
    testedAt:
      mapDateTime(row.tested_at),
    result:
      row.result,
    compatible:
      row.compatible,
    notes:
      row.notes,
  };
}