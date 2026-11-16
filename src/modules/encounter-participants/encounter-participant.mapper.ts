import type {
  EncounterParticipant,
} from './encounter-participant.types';

export interface EncounterParticipantRow {
  id: string;
  encounter_id: string;
  staff_id: string;
  participant_role: string;
  starts_at: string | Date | null;
  ends_at: string | Date | null;
  is_primary: boolean;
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

export function mapEncounterParticipantRowToDomain(
  row: EncounterParticipantRow
): EncounterParticipant {
  return {
    id:
      row.id,

    encounterId:
      row.encounter_id,

    staffId:
      row.staff_id,

    participantRole:
      row.participant_role,

    startsAt:
      mapDateTimeValue(
        row.starts_at
      ),

    endsAt:
      mapDateTimeValue(
        row.ends_at
      ),

    isPrimary:
      row.is_primary,
  };
}

export const mapEncounterParticipantRowToEncounterParticipant =
  mapEncounterParticipantRowToDomain;