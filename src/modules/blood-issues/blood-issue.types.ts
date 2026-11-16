/**
 * 17F — Blood Issues
 * Database table: hms.blood_issues
 */

export interface BloodIssueRow {
  id: string;
  blood_request_id: string;
  blood_unit_id: string;
  patient_id: string;
  encounter_id: string | null;
  issued_by_staff_id: string | null;
  received_by_staff_id: string | null;
  issued_at: Date | string;
  status: string;
  returned_at: Date | string | null;
  return_reason: string | null;
  transfused_at: Date | string | null;
  reaction_note: string | null;
}

export interface BloodIssue {
  id: string;
  bloodRequestId: string;
  bloodUnitId: string;
  patientId: string;
  encounterId: string | null;
  issuedByStaffId: string | null;
  receivedByStaffId: string | null;
  issuedAt: string;
  status: string;
  returnedAt: string | null;
  returnReason: string | null;
  transfusedAt: string | null;
  reactionNote: string | null;
}

export interface CreateBloodIssueDto {
  bloodRequestId: string;
  bloodUnitId: string;
  patientId: string;
  encounterId?: string | null;
  issuedByStaffId?: string | null;
  receivedByStaffId?: string | null;
  issuedAt?: string;
  status?: string;
  returnedAt?: string | null;
  returnReason?: string | null;
  transfusedAt?: string | null;
  reactionNote?: string | null;
}

export interface UpdateBloodIssueDto {
  bloodRequestId?: string;
  bloodUnitId?: string;
  patientId?: string;
  encounterId?: string | null;
  issuedByStaffId?: string | null;
  receivedByStaffId?: string | null;
  issuedAt?: string;
  status?: string;
  returnedAt?: string | null;
  returnReason?: string | null;
  transfusedAt?: string | null;
  reactionNote?: string | null;
}

export interface SearchBloodIssuesDto {
  bloodRequestId?: string;
  bloodUnitId?: string;
  patientId?: string;
  encounterId?: string;
  issuedByStaffId?: string;
  receivedByStaffId?: string;
  status?: string;
  limit?: number;
  offset?: number;
}

export interface BloodIssueListResult {
  items: BloodIssue[];
  total: number;
  limit: number;
  offset: number;
}