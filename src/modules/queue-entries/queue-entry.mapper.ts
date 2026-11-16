import type {
  QueueEntry,
} from './queue-entry.types';

export interface QueueEntryRow {
  id: string;
  queue_id: string;
  patient_id: string;
  appointment_id: string | null;
  encounter_id: string | null;
  ticket_number: string | null;
  priority: string | null;
  status: string;
  joined_at: string | Date;
  called_at: string | Date | null;
  service_started_at: string | Date | null;
  completed_at: string | Date | null;
  metadata: Record<string, unknown> | null;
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

export function mapQueueEntryRowToDomain(
  row: QueueEntryRow
): QueueEntry {
  return {
    id:
      row.id,

    queueId:
      row.queue_id,

    patientId:
      row.patient_id,

    appointmentId:
      row.appointment_id,

    encounterId:
      row.encounter_id,

    ticketNumber:
      row.ticket_number,

    priority:
      row.priority,

    status:
      row.status,

    joinedAt:
      row.joined_at instanceof Date
        ? row.joined_at.toISOString()
        : row.joined_at,

    calledAt:
      mapDateTimeValue(
        row.called_at
      ),

    serviceStartedAt:
      mapDateTimeValue(
        row.service_started_at
      ),

    completedAt:
      mapDateTimeValue(
        row.completed_at
      ),

    metadata:
      row.metadata ?? {},
  };
}

export const mapQueueEntryRowToQueueEntry =
  mapQueueEntryRowToDomain;