import type {
  Condition,
} from './condition.types';

export interface ConditionRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  code_system: string | null;
  code: string | null;
  name: string;
  category: string | null;
  clinical_status: string | null;
  verification_status: string | null;
  severity: string | null;
  onset_at: string | Date | null;
  abatement_at: string | Date | null;
  diagnosed_by: string | null;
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

export function mapConditionRowToDomain(
  row: ConditionRow
): Condition {
  return {
    id: row.id,
    patientId: row.patient_id,
    encounterId: row.encounter_id,
    codeSystem: row.code_system,
    code: row.code,
    name: row.name,
    category: row.category,
    clinicalStatus: row.clinical_status,
    verificationStatus:
      row.verification_status,
    severity: row.severity,
    onsetAt: mapDateTime(row.onset_at),
    abatementAt: mapDateTime(
      row.abatement_at
    ),
    diagnosedBy: row.diagnosed_by,
    recordedAt:
      row.recorded_at instanceof Date
        ? row.recorded_at.toISOString()
        : row.recorded_at,
    note: row.note,
    metadata: row.metadata ?? {},
  };
}