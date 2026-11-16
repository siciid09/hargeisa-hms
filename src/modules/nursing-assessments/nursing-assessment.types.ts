export interface NursingAssessment {
  id: string;
  patientId: string;
  encounterId: string;
  admissionId: string | null;
  assessmentType: string | null;
  assessedByStaffId: string;
  assessedAt: string;
  summary: string | null;
  fallRisk: string | null;
  pressureInjuryRisk: string | null;
  nutritionRisk: string | null;
  mobilityStatus: string | null;
  careNeeds: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateNursingAssessmentInput {
  patientId: string;
  encounterId: string;
  admissionId?: string | null;
  assessmentType?: string | null;
  assessedByStaffId: string;
  assessedAt?: Date;
  summary?: string | null;
  fallRisk?: string | null;
  pressureInjuryRisk?: string | null;
  nutritionRisk?: string | null;
  mobilityStatus?: string | null;
  careNeeds?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateNursingAssessmentInput {
  assessmentType?: string | null;
  summary?: string | null;
  fallRisk?: string | null;
  pressureInjuryRisk?: string | null;
  nutritionRisk?: string | null;
  mobilityStatus?: string | null;
  careNeeds?: string | null;
  metadata?: Record<string, unknown>;
}

export interface NursingAssessmentListFilters {
  patientId?: string;
  encounterId?: string;
  admissionId?: string;
  assessedByStaffId?: string;
  assessmentType?: string;
  limit: number;
  offset: number;
}