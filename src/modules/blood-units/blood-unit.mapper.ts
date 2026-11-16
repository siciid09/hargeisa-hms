import type {
  BloodUnit,
  BloodUnitRow,
} from './blood-unit.types';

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

export function mapBloodUnitRowToDomain(
  row: BloodUnitRow
): BloodUnit {
  return {
    id: row.id,
    donationId:
      row.donation_id,
    facilityId:
      row.facility_id,
    unitNumber:
      row.unit_number,
    componentType:
      row.component_type,
    bloodGroup:
      row.blood_group,
    rhesusFactor:
      row.rhesus_factor,
    volumeMl:
      mapNumber(row.volume_ml),
    collectedAt:
      mapDateTime(
        row.collected_at
      ),
    expiresAt:
      mapDateTime(
        row.expires_at
      ),
    storageLocationId:
      row.storage_location_id,
    status:
      row.status,
    quarantineReason:
      row.quarantine_reason,
    metadata:
      row.metadata ?? {},
  };
}