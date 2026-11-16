/**
 * 21B — Pre-op Assessment
 *
 * Backed by:
 * hms.clinical_notes
 *
 * note_type = 'preop_assessment'
 */

export interface PreopAssessmentMetadata {
  surgeryCaseId?: string | null;

  assessmentStatus?: string | null;

  procedurePlanned?: string | null;

  indication?: string | null;

  anesthesiaPlan?: string | null;

  allergiesReviewed?: boolean | null;

  medicationsReviewed?: boolean | null;

  fastingConfirmed?: boolean | null;

  consentConfirmed?: boolean | null;

  airwayAssessment?: string | null;

  cardiacRisk?: string | null;

  pulmonaryRisk?: string | null;

  bleedingRisk?: string | null;

  infectionRisk?: string | null;

  asaClass?: string | null;

  specialPrecautions?: string | null;

  clearanceStatus?: string | null;

  clearanceNotes?: string | null;

  [key: string]: unknown;
}

export interface PreopAssessmentRow {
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
  metadata: PreopAssessmentMetadata;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface PreopAssessment {
  id: string;
  patientId: string;
  encounterId: string | null;
  authorStaffId: string | null;
  assessmentType: 'preop_assessment';
  title: string | null;
  body: string;
  status: string;
  signedAt: string | null;
  signedBy: string | null;
  amendedFromNoteId: string | null;
  confidential: boolean;
  metadata: PreopAssessmentMetadata;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePreopAssessmentDto {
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

  surgeryCaseId?: string | null;

  assessmentStatus?: string | null;

  procedurePlanned?: string | null;

  indication?: string | null;

  anesthesiaPlan?: string | null;

  allergiesReviewed?: boolean | null;

  medicationsReviewed?: boolean | null;

  fastingConfirmed?: boolean | null;

  consentConfirmed?: boolean | null;

  airwayAssessment?: string | null;

  cardiacRisk?: string | null;

  pulmonaryRisk?: string | null;

  bleedingRisk?: string | null;

  infectionRisk?: string | null;

  asaClass?: string | null;

  specialPrecautions?: string | null;

  clearanceStatus?: string | null;

  clearanceNotes?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdatePreopAssessmentDto {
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

  surgeryCaseId?: string | null;

  assessmentStatus?: string | null;

  procedurePlanned?: string | null;

  indication?: string | null;

  anesthesiaPlan?: string | null;

  allergiesReviewed?: boolean | null;

  medicationsReviewed?: boolean | null;

  fastingConfirmed?: boolean | null;

  consentConfirmed?: boolean | null;

  airwayAssessment?: string | null;

  cardiacRisk?: string | null;

  pulmonaryRisk?: string | null;

  bleedingRisk?: string | null;

  infectionRisk?: string | null;

  asaClass?: string | null;

  specialPrecautions?: string | null;

  clearanceStatus?: string | null;

  clearanceNotes?: string | null;

  metadata?: Record<string, unknown>;
}

export interface SearchPreopAssessmentsDto {
  patientId?: string;

  encounterId?: string;

  surgeryCaseId?: string;

  status?: string;

  authorStaffId?: string;

  assessmentStatus?: string;

  clearanceStatus?: string;

  limit?: number;

  offset?: number;
}

export interface PreopAssessmentListResult {
  items: PreopAssessment[];
  total: number;
  limit: number;
  offset: number;
}