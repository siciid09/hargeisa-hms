import type {
  Referral,
} from './referral.types';

export interface ReferralRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  service_request_id: string | null;
  referral_type: string | null;
  from_department_id: string | null;
  to_department_id: string | null;
  to_organization_name: string | null;
  referred_by_staff_id: string | null;
  reason: string;
  priority: string | null;
  status: string;
  referred_at: string | Date;
  accepted_at: string | Date | null;
  completed_at: string | Date | null;
  notes: string | null;
  // Present on list/search rows only.
  patient_name?: string | null;
  patient_mrn?: string | null;
  from_department_name?: string | null;
  to_department_name?: string | null;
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

export function mapReferralRowToDomain(
  row: ReferralRow
): Referral {
  return {
    id:
      row.id,

    patientId:
      row.patient_id,

    encounterId:
      row.encounter_id,

    serviceRequestId:
      row.service_request_id,

    referralType:
      row.referral_type,

    fromDepartmentId:
      row.from_department_id,

    toDepartmentId:
      row.to_department_id,

    toOrganizationName:
      row.to_organization_name,

    referredByStaffId:
      row.referred_by_staff_id,

    reason:
      row.reason,

    priority:
      row.priority,

    status:
      row.status,

    referredAt:
      mapDateTime(
        row.referred_at
      )!,

    acceptedAt:
      mapDateTime(
        row.accepted_at
      ),

    completedAt:
      mapDateTime(
        row.completed_at
      ),

    notes:
      row.notes,

    ...(row.patient_name !== undefined || row.patient_mrn !== undefined
      ? {
          patientName: row.patient_name ?? null,
          patientMrn: row.patient_mrn ?? null,
          fromDepartmentName: row.from_department_name ?? null,
          toDepartmentName: row.to_department_name ?? null,
        }
      : {}),
  };
}