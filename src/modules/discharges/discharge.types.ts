export interface Discharge {
  id: string;
  admissionId: string;
  patientId: string;
  encounterId: string;
  dischargedByStaffId: string | null;
  dischargedAt: string;
  disposition: string | null;
  finalDiagnosisSummary: string | null;
  treatmentSummary: string | null;
  dischargeInstructions: string | null;
  followUpPlan: string | null;
  medicationSummary: string | null;
  conditionAtDischarge: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface CreateDischargeDTO {
  admissionId: string;
  patientId: string;
  encounterId: string;
  dischargedByStaffId?: string | null;
  dischargedAt: string;
  disposition?: string | null;
  finalDiagnosisSummary?: string | null;
  treatmentSummary?: string | null;
  dischargeInstructions?: string | null;
  followUpPlan?: string | null;
  medicationSummary?: string | null;
  conditionAtDischarge?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateDischargeDTO {
  admissionId?: string;
  patientId?: string;
  encounterId?: string;
  dischargedByStaffId?: string | null;
  dischargedAt?: string;
  disposition?: string | null;
  finalDiagnosisSummary?: string | null;
  treatmentSummary?: string | null;
  dischargeInstructions?: string | null;
  followUpPlan?: string | null;
  medicationSummary?: string | null;
  conditionAtDischarge?: string | null;
  metadata?: Record<string, unknown>;
}

export interface DischargeSearchDTO {
  admissionId?: string;
  patientId?: string;
  encounterId?: string;
  dischargedByStaffId?: string;
  disposition?: string;
  dischargedFrom?: string;
  dischargedTo?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface DischargeListResult {
  data: Discharge[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}