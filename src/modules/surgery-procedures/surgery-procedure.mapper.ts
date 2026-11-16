import type {
  SurgeryProcedure,
  SurgeryProcedureRow,
} from './surgery-procedure.types';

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

export function mapSurgeryProcedureRowToDomain(
  row: SurgeryProcedureRow
): SurgeryProcedure {
  return {
    id: row.id,

    patientId:
      row.patient_id,

    encounterId:
      row.encounter_id,

    serviceRequestId:
      row.service_request_id,

    codeSystem:
      row.code_system,

    code:
      row.code,

    name:
      row.name,

    status:
      row.status,

    performedStart:
      mapDateTime(
        row.performed_start
      ),

    performedEnd:
      mapDateTime(
        row.performed_end
      ),

    performerStaffId:
      row.performer_staff_id,

    locationId:
      row.location_id,

    reason:
      row.reason,

    outcome:
      row.outcome,

    complications:
      row.complications,

    note:
      row.note,

    metadata:
      row.metadata ?? {},
  };
}