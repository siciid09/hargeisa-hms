/**
 * 21E — Post-op / Recovery
 *
 * Backed by:
 * hms.clinical_notes
 *
 * note_type = 'postop_recovery'
 */

export interface PostopRecoveryMetadata {
  procedureId?: string | null;

  recoveryStatus?: string | null;

  recoveryPhase?: string | null;

  airwayStatus?: string | null;

  breathingStatus?: string | null;

  circulationStatus?: string | null;

  consciousnessStatus?: string | null;

  painScore?: number | null;

  nauseaVomiting?: string | null;

  woundStatus?: string | null;

  bleedingStatus?: string | null;

  oxygenTherapy?: string | null;

  vitalSignsSummary?: string | null;

  recoveryLocation?: string | null;

  complications?: string | null;

  postOpDiagnosis?: string | null;

  immediatePlan?: string | null;

  followUpPlan?: string | null;

  [key: string]: unknown;
}

export interface PostopRecoveryRow {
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
  metadata: PostopRecoveryMetadata;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface PostopRecovery {
  id: string;
  patientId: string;
  encounterId: string | null;
  authorStaffId: string | null;
  recoveryType: 'postop_recovery';
  title: string | null;
  body: string;
  status: string;
  signedAt: string | null;
  signedBy: string | null;
  amendedFromNoteId: string | null;
  confidential: boolean;
  metadata: PostopRecoveryMetadata;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePostopRecoveryDto {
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

  recoveryStatus?: string | null;
  recoveryPhase?: string | null;

  airwayStatus?: string | null;
  breathingStatus?: string | null;
  circulationStatus?: string | null;
  consciousnessStatus?: string | null;

  painScore?: number | null;

  nauseaVomiting?: string | null;
  woundStatus?: string | null;
  bleedingStatus?: string | null;
  oxygenTherapy?: string | null;
  vitalSignsSummary?: string | null;

  recoveryLocation?: string | null;
  complications?: string | null;
  postOpDiagnosis?: string | null;
  immediatePlan?: string | null;
  followUpPlan?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdatePostopRecoveryDto {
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

  recoveryStatus?: string | null;
  recoveryPhase?: string | null;

  airwayStatus?: string | null;
  breathingStatus?: string | null;
  circulationStatus?: string | null;
  consciousnessStatus?: string | null;

  painScore?: number | null;

  nauseaVomiting?: string | null;
  woundStatus?: string | null;
  bleedingStatus?: string | null;
  oxygenTherapy?: string | null;
  vitalSignsSummary?: string | null;

  recoveryLocation?: string | null;
  complications?: string | null;
  postOpDiagnosis?: string | null;
  immediatePlan?: string | null;
  followUpPlan?: string | null;

  metadata?: Record<string, unknown>;
}

export interface SearchPostopRecoveriesDto {
  patientId?: string;
  encounterId?: string;
  procedureId?: string;
  status?: string;
  authorStaffId?: string;
  recoveryStatus?: string;
  recoveryPhase?: string;
  limit?: number;
  offset?: number;
}