import type {
  AnesthesiaRecord,
  AnesthesiaRecordRow,
} from './anesthesia-record.types';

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

export function mapAnesthesiaRecordRowToDomain(
  row: AnesthesiaRecordRow
): AnesthesiaRecord {
  const createdAt =
    mapDateTime(row.created_at);

  const updatedAt =
    mapDateTime(row.updated_at);

  if (!createdAt) {
    throw new Error(
      'Anesthesia record is missing created_at.'
    );
  }

  if (!updatedAt) {
    throw new Error(
      'Anesthesia record is missing updated_at.'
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

    recordType:
      'anesthesia_record',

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