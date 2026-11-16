import type {
  GasCylinder,
  GasCylinderRow,
} from './gas-cylinder.types';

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

function mapNumber(
  value: number | string | null
): number | null {
  if (value === null) {
    return null;
  }

  if (typeof value === 'number') {
    return value;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed)
    ? parsed
    : null;
}

export function mapGasCylinderRowToDomain(
  row: GasCylinderRow
): GasCylinder {
  return {
    id: row.id,
    facilityId:
      row.facility_id,
    gasTypeId:
      row.gas_type_id,
    cylinderNumber:
      row.cylinder_number,
    serialNumber:
      row.serial_number,
    capacity:
      mapNumber(row.capacity),
    capacityUnit:
      row.capacity_unit,
    currentLocationId:
      row.current_location_id,
    status:
      row.status,
    lastFilledAt:
      mapDateTime(
        row.last_filled_at
      ),
    lastInspectedAt:
      mapDateTime(
        row.last_inspected_at
      ),
    nextInspectionAt:
      mapDateTime(
        row.next_inspection_at
      ),
    metadata:
      row.metadata ?? {},
  };
}