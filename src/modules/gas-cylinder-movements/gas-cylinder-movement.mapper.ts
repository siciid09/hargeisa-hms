import type {
  GasCylinderMovement,
  GasCylinderMovementRow,
} from './gas-cylinder-movement.types';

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

export function mapGasCylinderMovementRowToDomain(
  row: GasCylinderMovementRow
): GasCylinderMovement {
  const movedAt =
    mapDateTime(row.moved_at);

  if (!movedAt) {
    throw new Error(
      'Gas cylinder movement is missing moved_at.'
    );
  }

  return {
    id: row.id,
    cylinderId:
      row.cylinder_id,
    fromLocationId:
      row.from_location_id,
    toLocationId:
      row.to_location_id,
    movementType:
      row.movement_type,
    patientId:
      row.patient_id,
    encounterId:
      row.encounter_id,
    movedByStaffId:
      row.moved_by_staff_id,
    movedAt,
    returnedAt:
      mapDateTime(
        row.returned_at
      ),
    notes:
      row.notes,
  };
}