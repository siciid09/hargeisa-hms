import type {
  IcuAdmission,
  IcuAdmissionRow,
} from './icu-admission.types';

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

export function mapIcuAdmissionRowToDomain(
  row: IcuAdmissionRow
): IcuAdmission {
  const admittedAt =
    mapDateTime(row.admitted_at);

  const createdAt =
    mapDateTime(row.created_at);

  const updatedAt =
    mapDateTime(row.updated_at);

  if (!admittedAt) {
    throw new Error(
      'ICU admission is missing admitted_at.'
    );
  }

  if (!createdAt) {
    throw new Error(
      'ICU admission is missing created_at.'
    );
  }

  if (!updatedAt) {
    throw new Error(
      'ICU admission is missing updated_at.'
    );
  }

  return {
    id: row.id,

    encounterId:
      row.encounter_id,

    patientId:
      row.patient_id,

    admissionNumber:
      row.admission_number,

    admittedByStaffId:
      row.admitted_by_staff_id,

    admissionType:
      row.admission_type,

    admissionSource:
      row.admission_source,

    admissionReason:
      row.admission_reason,

    admittedAt,

    expectedDischargeAt:
      mapDateTime(
        row.expected_discharge_at
      ),

    dischargedAt:
      mapDateTime(
        row.discharged_at
      ),

    dischargeDisposition:
      row.discharge_disposition,

    status:
      row.status,

    metadata:
      row.metadata ?? {},

    createdAt,

    updatedAt,
  };
}