import type {
  Allergy,
} from './allergy.types';

export interface AllergyRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  substance_code: string | null;
  substance_name: string;
  allergy_type: string | null;
  clinical_status: string | null;
  verification_status: string | null;
  criticality: string | null;
  reaction_summary: string | null;
  onset_at: string | Date | null;
  recorded_by: string | null;
  recorded_at: string | Date;
  note: string | null;
  metadata: Record<string, unknown> | null;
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

export function mapAllergyRowToDomain(
  row: AllergyRow
): Allergy {
  return {
    id: row.id,
    patientId: row.patient_id,
    encounterId: row.encounter_id,
    substanceCode: row.substance_code,
    substanceName: row.substance_name,
    allergyType: row.allergy_type,
    clinicalStatus: row.clinical_status,
    verificationStatus: row.verification_status,
    criticality: row.criticality,
    reactionSummary: row.reaction_summary,
    onsetAt: mapDateTime(row.onset_at),
    recordedBy: row.recorded_by,
    recordedAt:
      row.recorded_at instanceof Date
        ? row.recorded_at.toISOString()
        : row.recorded_at,
    note: row.note,
    metadata: row.metadata ?? {},
  };
}