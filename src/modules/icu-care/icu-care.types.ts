/**
 * 23D — ICU Care
 *
 * ICU care plans are represented by append-only hms.icu_assessments linked
 * to an ICU stay; finalized assessments require linked corrections.
 */

export interface IcuCareMetadata {
  icu?: boolean;

  unitType?: string | null;

  icuAdmissionId?: string | null;

  bedAssignmentId?: string | null;

  bedId?: string | null;

  careType?: string | null;

  careLevel?: string | null;

  acuityLevel?: string | null;

  primaryDiagnosis?: string | null;

  secondaryDiagnoses?: string[] | null;

  clinicalGoals?: string[] | null;

  interventions?: string[] | null;

  monitoringPlan?: string | null;

  respiratorySupportPlan?: string | null;

  hemodynamicSupportPlan?: string | null;

  nutritionPlan?: string | null;

  mobilityPlan?: string | null;

  infectionPreventionPlan?: string | null;

  skinCarePlan?: string | null;

  medicationManagementPlan?: string | null;

  familyCommunicationPlan?: string | null;

  escalationPlan?: string | null;

  dischargeCriteria?: string | null;

  transferCriteria?: string | null;

  codeStatus?: string | null;

  isolationRequired?: boolean | null;

  isolationType?: string | null;

  attendingStaffId?: string | null;

  nursingLeadStaffId?: string | null;

  [key: string]: unknown;
}

export interface IcuCareRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  title: string;
  description: string | null;
  status: string;
  intent: string | null;
  starts_at: Date | string | null;
  ends_at: Date | string | null;
  author_staff_id: string | null;
  metadata: IcuCareMetadata;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface IcuCare {
  id: string;
  patientId: string;
  encounterId: string | null;
  title: string;
  description: string | null;
  status: string;
  intent: string | null;
  startsAt: string | null;
  endsAt: string | null;
  authorStaffId: string | null;
  metadata: IcuCareMetadata;
  createdAt: string;
  updatedAt: string;
}

export interface CreateIcuCareDto {
  patientId: string;

  encounterId?: string | null;

  title: string;

  description?: string | null;

  status?: string;

  intent?: string | null;

  startsAt?: string | null;

  endsAt?: string | null;

  authorStaffId?: string | null;

  icuAdmissionId?: string | null;

  bedAssignmentId?: string | null;

  bedId?: string | null;

  careType?: string | null;

  careLevel?: string | null;

  acuityLevel?: string | null;

  primaryDiagnosis?: string | null;

  secondaryDiagnoses?: string[] | null;

  clinicalGoals?: string[] | null;

  interventions?: string[] | null;

  monitoringPlan?: string | null;

  respiratorySupportPlan?: string | null;

  hemodynamicSupportPlan?: string | null;

  nutritionPlan?: string | null;

  mobilityPlan?: string | null;

  infectionPreventionPlan?: string | null;

  skinCarePlan?: string | null;

  medicationManagementPlan?: string | null;

  familyCommunicationPlan?: string | null;

  escalationPlan?: string | null;

  dischargeCriteria?: string | null;

  transferCriteria?: string | null;

  codeStatus?: string | null;

  isolationRequired?: boolean | null;

  isolationType?: string | null;

  attendingStaffId?: string | null;

  nursingLeadStaffId?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdateIcuCareDto {
  patientId?: string;

  encounterId?: string | null;

  title?: string;

  description?: string | null;

  status?: string;

  intent?: string | null;

  startsAt?: string | null;

  endsAt?: string | null;

  authorStaffId?: string | null;

  icuAdmissionId?: string | null;

  bedAssignmentId?: string | null;

  bedId?: string | null;

  careType?: string | null;

  careLevel?: string | null;

  acuityLevel?: string | null;

  primaryDiagnosis?: string | null;

  secondaryDiagnoses?: string[] | null;

  clinicalGoals?: string[] | null;

  interventions?: string[] | null;

  monitoringPlan?: string | null;

  respiratorySupportPlan?: string | null;

  hemodynamicSupportPlan?: string | null;

  nutritionPlan?: string | null;

  mobilityPlan?: string | null;

  infectionPreventionPlan?: string | null;

  skinCarePlan?: string | null;

  medicationManagementPlan?: string | null;

  familyCommunicationPlan?: string | null;

  escalationPlan?: string | null;

  dischargeCriteria?: string | null;

  transferCriteria?: string | null;

  codeStatus?: string | null;

  isolationRequired?: boolean | null;

  isolationType?: string | null;

  attendingStaffId?: string | null;

  nursingLeadStaffId?: string | null;

  metadata?: Record<string, unknown>;
}

export interface SearchIcuCareDto {
  patientId?: string;

  encounterId?: string;

  icuAdmissionId?: string;

  bedAssignmentId?: string;

  status?: string;

  careType?: string;

  careLevel?: string;

  acuityLevel?: string;

  attendingStaffId?: string;

  nursingLeadStaffId?: string;

  limit?: number;

  offset?: number;
}
