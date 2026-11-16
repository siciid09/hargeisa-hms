import type {
  EncounterLocation,
} from './encounter-location.types';

export interface EncounterLocationRow {
  id: string;
  encounter_id: string;
  location_id: string;
  status: string | null;
  starts_at: string | Date;
  ends_at: string | Date | null;
}

function mapDateTimeValue(
  value: string | Date | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

function mapRequiredDateTimeValue(
  value: string | Date
): string {
  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

export function mapEncounterLocationRowToDomain(
  row: EncounterLocationRow
): EncounterLocation {
  return {
    id:
      row.id,

    encounterId:
      row.encounter_id,

    locationId:
      row.location_id,

    status:
      row.status,

    startsAt:
      mapRequiredDateTimeValue(
        row.starts_at
      ),

    endsAt:
      mapDateTimeValue(
        row.ends_at
      ),
  };
}

export const mapEncounterLocationRowToEncounterLocation =
  mapEncounterLocationRowToDomain;