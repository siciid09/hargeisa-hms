import type {
  BloodIssue,
  BloodIssueRow,
} from './blood-issue.types';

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

export function mapBloodIssueRowToDomain(
  row: BloodIssueRow
): BloodIssue {
  const issuedAt =
    mapDateTime(row.issued_at);

  if (!issuedAt) {
    throw new Error(
      'Blood issue is missing issued_at.'
    );
  }

  return {
    id: row.id,
    bloodRequestId:
      row.blood_request_id,
    bloodUnitId:
      row.blood_unit_id,
    patientId:
      row.patient_id,
    encounterId:
      row.encounter_id,
    issuedByStaffId:
      row.issued_by_staff_id,
    receivedByStaffId:
      row.received_by_staff_id,
    issuedAt,
    status:
      row.status,
    returnedAt:
      mapDateTime(
        row.returned_at
      ),
    returnReason:
      row.return_reason,
    transfusedAt:
      mapDateTime(
        row.transfused_at
      ),
    reactionNote:
      row.reaction_note,
  };
}