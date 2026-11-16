export interface Referral {
  id: string;
  patientId: string;
  encounterId: string | null;
  serviceRequestId: string | null;
  referralType: string | null;
  fromDepartmentId: string | null;
  toDepartmentId: string | null;
  toOrganizationName: string | null;
  referredByStaffId: string | null;
  reason: string;
  priority: string | null;
  status: string;
  referredAt: string;
  acceptedAt: string | null;
  completedAt: string | null;
  notes: string | null;
  // Present on list/search results only.
  patientName?: string | null;
  patientMrn?: string | null;
  fromDepartmentName?: string | null;
  toDepartmentName?: string | null;
}

export interface CreateReferralDTO {
  patientId: string;
  encounterId?: string | null;
  serviceRequestId?: string | null;
  referralType?: string | null;
  fromDepartmentId?: string | null;
  toDepartmentId?: string | null;
  toOrganizationName?: string | null;
  referredByStaffId?: string | null;
  reason: string;
  priority?: string | null;
  status?: string;
  referredAt?: string;
  acceptedAt?: string | null;
  completedAt?: string | null;
  notes?: string | null;
}

export interface UpdateReferralDTO {
  patientId?: string;
  encounterId?: string | null;
  serviceRequestId?: string | null;
  referralType?: string | null;
  fromDepartmentId?: string | null;
  toDepartmentId?: string | null;
  toOrganizationName?: string | null;
  referredByStaffId?: string | null;
  reason?: string;
  priority?: string | null;
  status?: string;
  acceptedAt?: string | null;
  completedAt?: string | null;
  notes?: string | null;
}

export interface ReferralSearchDTO {
  patientId?: string;
  encounterId?: string;
  serviceRequestId?: string;
  referralType?: string;
  fromDepartmentId?: string;
  toDepartmentId?: string;
  toOrganizationName?: string;
  referredByStaffId?: string;
  priority?: string;
  status?: string;
  referredFrom?: string;
  referredTo?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface ReferralListResult {
  data: Referral[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}