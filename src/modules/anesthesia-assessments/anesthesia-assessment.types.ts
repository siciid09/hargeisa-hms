/**
 * 22A — Anesthesia Assessments
 *
 * Database backing:
 * hms.clinical_notes
 *
 * note_type = 'anesthesia_assessment'
 */

export interface AnesthesiaAssessmentMetadata {
  procedureId?: string | null;

  assessmentStatus?: string | null;

  anesthesiaType?: string | null;

  airwayAssessment?: string | null;

  airwayRisk?: string | null;

  asaClass?: string | null;

  allergiesReviewed?: boolean | null;

  medicationReviewCompleted?: boolean | null;

  previousAnesthesiaIssues?: string | null;

  relevantMedicalHistory?: string | null;

  cardiacAssessment?: string | null;

  pulmonaryAssessment?: string | null;

  neurologicalAssessment?: string | null;

  renalAssessment?: string | null;

  hepaticAssessment?: string | null;

  bleedingRisk?: string | null;

  fastingStatus?: string | null;

  aspirationRisk?: string | null;

  infectionRisk?: string | null;

  pregnancyStatus?: string | null;

  airwayPlan?: string | null;

  monitoringPlan?: string | null;

  postoperativePlan?: string | null;

  anesthesiaConsentStatus?: string | null;

  anesthesiaPlan?: string | null;

  specialConsiderations?: string | null;

  [key: string]: unknown;
}

export interface AnesthesiaAssessmentRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  author_staff_id: string | null;
  note_type: string;
  title: string | null;
  body: string;
  status: string;
  signed_at: Date | string | null;
  signed_by: string | null;
  amended_from_note_id: string | null;
  confidential: boolean;
  metadata: AnesthesiaAssessmentMetadata;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface AnesthesiaAssessment {
  id: string;
  patientId: string;
  encounterId: string | null;
  authorStaffId: string | null;
  assessmentType: 'anesthesia_assessment';
  title: string | null;
  body: string;
  status: string;
  signedAt: string | null;
  signedBy: string | null;
  amendedFromNoteId: string | null;
  confidential: boolean;
  metadata: AnesthesiaAssessmentMetadata;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAnesthesiaAssessmentDto {
  patientId: string;

  encounterId?: string | null;

  authorStaffId?: string | null;

  title?: string | null;

  body: string;

  status?: string;

  signedAt?: string | null;

  signedBy?: string | null;

  amendedFromNoteId?: string | null;

  confidential?: boolean;

  procedureId?: string | null;

  assessmentStatus?: string | null;

  anesthesiaType?: string | null;

  airwayAssessment?: string | null;

  airwayRisk?: string | null;

  asaClass?: string | null;

  allergiesReviewed?: boolean | null;

  medicationReviewCompleted?: boolean | null;

  previousAnesthesiaIssues?: string | null;

  relevantMedicalHistory?: string | null;

  cardiacAssessment?: string | null;

  pulmonaryAssessment?: string | null;

  neurologicalAssessment?: string | null;

  renalAssessment?: string | null;

  hepaticAssessment?: string | null;

  bleedingRisk?: string | null;

  fastingStatus?: string | null;

  aspirationRisk?: string | null;

  infectionRisk?: string | null;

  pregnancyStatus?: string | null;

  airwayPlan?: string | null;

  monitoringPlan?: string | null;

  postoperativePlan?: string | null;

  anesthesiaConsentStatus?: string | null;

  anesthesiaPlan?: string | null;

  specialConsiderations?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdateAnesthesiaAssessmentDto {
  patientId?: string;

  encounterId?: string | null;

  authorStaffId?: string | null;

  title?: string | null;

  body?: string;

  status?: string;

  signedAt?: string | null;

  signedBy?: string | null;

  amendedFromNoteId?: string | null;

  confidential?: boolean;

  procedureId?: string | null;

  assessmentStatus?: string | null;

  anesthesiaType?: string | null;

  airwayAssessment?: string | null;

  airwayRisk?: string | null;

  asaClass?: string | null;

  allergiesReviewed?: boolean | null;

  medicationReviewCompleted?: boolean | null;

  previousAnesthesiaIssues?: string | null;

  relevantMedicalHistory?: string | null;

  cardiacAssessment?: string | null;

  pulmonaryAssessment?: string | null;

  neurologicalAssessment?: string | null;

  renalAssessment?: string | null;

  hepaticAssessment?: string | null;

  bleedingRisk?: string | null;

  fastingStatus?: string | null;

  aspirationRisk?: string | null;

  infectionRisk?: string | null;

  pregnancyStatus?: string | null;

  airwayPlan?: string | null;

  monitoringPlan?: string | null;

  postoperativePlan?: string | null;

  anesthesiaConsentStatus?: string | null;

  anesthesiaPlan?: string | null;

  specialConsiderations?: string | null;

  metadata?: Record<string, unknown>;
}

export interface SearchAnesthesiaAssessmentsDto {
  patientId?: string;

  encounterId?: string;

  procedureId?: string;

  status?: string;

  authorStaffId?: string;

  assessmentStatus?: string;

  anesthesiaType?: string;

  asaClass?: string;

  limit?: number;

  offset?: number;
}