import type {
  TriageAssessment,
} from './triage-assessment.types';

export interface TriageAssessmentRow {
  id: string;
  patient_id: string;
  encounter_id: string;
  triage_level: string | null;
  chief_complaint: string | null;
  arrival_mode: string | null;
  assessed_by_staff_id: string | null;
  assessed_at: string | Date;
  pain_score: number | string | null;
  consciousness_level: string | null;
  notes: string | null;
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

function mapNumber(
  value: number | string | null
): number | null {
  if (value == null) {
    return null;
  }

  return typeof value === 'number'
    ? value
    : Number(value);
}

export function mapTriageAssessmentRowToDomain(
  row: TriageAssessmentRow
): TriageAssessment {
  return {
    id:
      row.id,

    patientId:
      row.patient_id,

    encounterId:
      row.encounter_id,

    triageLevel:
      row.triage_level,

    chiefComplaint:
      row.chief_complaint,

    arrivalMode:
      row.arrival_mode,

    assessedByStaffId:
      row.assessed_by_staff_id,

    assessedAt:
      mapDateTime(
        row.assessed_at
      )!,

    painScore:
      mapNumber(
        row.pain_score
      ),

    consciousnessLevel:
      row.consciousness_level,

    notes:
      row.notes,

    metadata:
      row.metadata ?? {},
  };
}