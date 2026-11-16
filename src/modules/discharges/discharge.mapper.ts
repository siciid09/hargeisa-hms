import type {
  Discharge,
} from './discharge.types';

export interface DischargeRow {
  id: string;
  admission_id: string;
  patient_id: string;
  encounter_id: string;
  discharged_by_staff_id: string | null;
  discharged_at: string | Date;
  disposition: string | null;
  final_diagnosis_summary: string | null;
  treatment_summary: string | null;
  discharge_instructions: string | null;
  follow_up_plan: string | null;
  medication_summary: string | null;
  condition_at_discharge: string | null;
  metadata: Record<string, unknown>;
  created_at: string | Date;
}

function mapDateTime(
  value:
    | string
    | Date
    | null
): string | null {
  if (value == null) {
    return null;
  }

  return value instanceof Date
    ? value.toISOString()
    : value;
}

export function mapDischargeRowToDomain(
  row: DischargeRow
): Discharge {
  return {
    id:
      row.id,

    admissionId:
      row.admission_id,

    patientId:
      row.patient_id,

    encounterId:
      row.encounter_id,

    dischargedByStaffId:
      row.discharged_by_staff_id,

    dischargedAt:
      mapDateTime(
        row.discharged_at
      )!,

    disposition:
      row.disposition,

    finalDiagnosisSummary:
      row.final_diagnosis_summary,

    treatmentSummary:
      row.treatment_summary,

    dischargeInstructions:
      row.discharge_instructions,

    followUpPlan:
      row.follow_up_plan,

    medicationSummary:
      row.medication_summary,

    conditionAtDischarge:
      row.condition_at_discharge,

    metadata:
      row.metadata ?? {},

    createdAt:
      mapDateTime(
        row.created_at
      )!,
  };
}