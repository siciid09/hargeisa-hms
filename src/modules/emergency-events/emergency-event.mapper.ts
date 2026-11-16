import type {
  EmergencyEvent,
} from './emergency-event.types';

export interface EmergencyEventRow {
  id: string;
  encounter_id: string;
  patient_id: string;
  event_type: string;
  severity: string | null;
  started_at: string | Date;
  ended_at: string | Date | null;
  lead_staff_id: string | null;
  summary: string | null;
  outcome: string | null;
  metadata: Record<string, unknown>;
}

function mapDateTime(
  value: string | Date | null
): string | null {
  if (value == null) {
    return null;
  }

  return value instanceof Date
    ? value.toISOString()
    : value;
}

export function mapEmergencyEventRowToDomain(
  row: EmergencyEventRow
): EmergencyEvent {
  return {
    id:
      row.id,

    encounterId:
      row.encounter_id,

    patientId:
      row.patient_id,

    eventType:
      row.event_type,

    severity:
      row.severity,

    startedAt:
      mapDateTime(
        row.started_at
      )!,

    endedAt:
      mapDateTime(
        row.ended_at
      ),

    leadStaffId:
      row.lead_staff_id,

    summary:
      row.summary,

    outcome:
      row.outcome,

    metadata:
      row.metadata ?? {},
  };
}