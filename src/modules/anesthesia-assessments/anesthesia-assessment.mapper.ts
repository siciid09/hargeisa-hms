import type {
  AnesthesiaAssessment,
  AnesthesiaAssessmentRow,
} from './anesthesia-assessment.types';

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

export function mapAnesthesiaAssessmentRowToDomain(
  row: AnesthesiaAssessmentRow
): AnesthesiaAssessment {
  const createdAt =
    mapDateTime(row.created_at);

  const updatedAt =
    mapDateTime(row.updated_at);

  if (!createdAt) {
    throw new Error(
      'Anesthesia assessment is missing created_at.'
    );
  }

  if (!updatedAt) {
    throw new Error(
      'Anesthesia assessment is missing updated_at.'
    );
  }

  return {
    id: row.id,

    patientId:
      row.patient_id,

    encounterId:
      row.encounter_id,

    authorStaffId:
      row.author_staff_id,

    assessmentType:
      'anesthesia_assessment',

    title:
      row.title,

    body:
      row.body,

    status:
      row.status,

    signedAt:
      mapDateTime(
        row.signed_at
      ),

    signedBy:
      row.signed_by,

    amendedFromNoteId:
      row.amended_from_note_id,

    confidential:
      row.confidential,

    metadata:
      row.metadata ?? {},

    createdAt,

    updatedAt,
  };
}