import type {
  ClinicalNote,
} from './clinical-note.types';

export interface ClinicalNoteRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  author_staff_id: string | null;
  note_type: string;
  title: string | null;
  body: string;
  status: string;
  signed_at: string | Date | null;
  signed_by: string | null;
  amended_from_note_id: string | null;
  confidential: boolean;
  metadata:
    | Record<string, unknown>
    | null;
  created_at: string | Date;
  updated_at: string | Date;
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

function mapRequiredDateTime(
  value: string | Date
): string {
  return value instanceof Date
    ? value.toISOString()
    : value;
}

export function mapClinicalNoteRowToDomain(
  row: ClinicalNoteRow
): ClinicalNote {
  return {
    id: row.id,
    patientId: row.patient_id,
    encounterId: row.encounter_id,
    authorStaffId:
      row.author_staff_id,
    noteType: row.note_type,
    title: row.title,
    body: row.body,
    status: row.status,
    signedAt: mapDateTime(
      row.signed_at
    ),
    signedBy: row.signed_by,
    amendedFromNoteId:
      row.amended_from_note_id,
    confidential:
      row.confidential,
    metadata:
      row.metadata ?? {},
    createdAt:
      mapRequiredDateTime(
        row.created_at
      ),
    updatedAt:
      mapRequiredDateTime(
        row.updated_at
      ),
  };
}