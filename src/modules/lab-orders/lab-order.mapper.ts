import {
  LabOrder,
} from './lab-order.types';

export interface LabOrderRow {
  id: string;
  service_request_id: string;
  patient_id: string;
  patient_name?: string | null;
  medical_record_number?: string | null;
  test_names?: string | null;
  request_number?: string | null;
  encounter_number?: string | null;
  specimen_codes?: string | null;
  requested_by_name?: string | null;
  encounter_id: string | null;
  test_id: string | null;
  status: string;
  ordered_at: string | Date;
  submitted_at?: string | Date | null;
  completed_at?: string | Date | null;
  cancelled_at?: string | Date | null;
  specimen_required: boolean;
  instructions: string | null;
}

function toISOStringOrNull(value: string | Date | null | undefined): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : value;
}

export function mapLabOrderRowToDomain(
  row: LabOrderRow
): LabOrder {
  return {
    id: row.id,

    serviceRequestId:
      row.service_request_id,

    patientId:
      row.patient_id,

    patientName:
      row.patient_name,

    mrn:
      row.medical_record_number,

    testNames:
      row.test_names,
    requestNumber: row.request_number ?? null,
    encounterNumber: row.encounter_number ?? null,
    requestedByName: row.requested_by_name ?? null,

    encounterId:
      row.encounter_id,

    testId:
      row.test_id,

    status:
      row.status,

    orderedAt:
      row.ordered_at instanceof Date
        ? row.ordered_at.toISOString()
        : row.ordered_at,

    submittedAt:
      toISOStringOrNull(row.submitted_at),

    completedAt:
      toISOStringOrNull(row.completed_at),

    cancelledAt:
      toISOStringOrNull(row.cancelled_at),

    specimenRequired:
      row.specimen_required,

    instructions:
      row.instructions,
  };
}
