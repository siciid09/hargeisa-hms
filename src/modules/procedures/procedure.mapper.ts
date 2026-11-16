import type {
  Procedure,
} from './procedure.types';

export interface ProcedureRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  service_request_id: string | null;
  code_system: string | null;
  code: string | null;
  name: string;
  status: string;
  performed_start:
    | string
    | Date
    | null;
  performed_end:
    | string
    | Date
    | null;
  performer_staff_id:
    string | null;
  location_id:
    string | null;
  reason: string | null;
  outcome: string | null;
  complications: string | null;
  note: string | null;
  metadata:
    | Record<string, unknown>
    | null;
}

function mapDateTime(
  value: string | Date | null
): string | null {
  if (value === null) {
    return null;
  }

  return value instanceof Date
    ? value.toISOString()
    : value;
}

export function mapProcedureRowToDomain(
  row: ProcedureRow
): Procedure {
  return {
    id: row.id,
    patientId: row.patient_id,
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