/**
 * 22C — Anesthesia Recovery / Monitoring
 *
 * Database backing:
 * hms.clinical_notes
 *
 * note_type = 'anesthesia_recovery'
 */

export interface AnesthesiaRecoveryMetadata {
  anesthesiaRecordId?: string | null;

  procedureId?: string | null;

  recoveryStatus?: string | null;

  recoveryPhase?: string | null;

  recoveryStart?: string | null;

  recoveryEnd?: string | null;

  recoveryLocation?: string | null;

  airwayStatus?: string | null;

  breathingStatus?: string | null;

  circulationStatus?: string | null;

  consciousnessStatus?: string | null;

  oxygenTherapy?: string | null;

  oxygenSaturation?: number | null;

  oxygenSaturationUnit?: string | null;

  respiratoryRate?: number | null;

  respiratoryRateUnit?: string | null;

  heartRate?: number | null;

  heartRateUnit?: string | null;

  systolicBloodPressure?: number | null;

  diastolicBloodPressure?: number | null;

  bloodPressureUnit?: string | null;

  temperature?: number | null;

  temperatureUnit?: string | null;

  painScore?: number | null;

  sedationScore?: number | null;

  nauseaScore?: number | null;

  neurologicalStatus?: string | null;

  woundStatus?: string | null;

  bleedingStatus?: string | null;

  urineOutputMl?: number | null;

  fluidBalanceSummary?: string | null;

  complications?: string | null;

  interventions?: string | null;

  responseToInterventions?: string | null;

  recoveryCriteria?: string | null;

  dischargeReadiness?: string | null;

  disposition?: string | null;

  handoverSummary?: string | null;

  followUpPlan?: string | null;

  specialInstructions?: string | null;

  [key: string]: unknown;
}

export interface AnesthesiaRecoveryRow {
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
  metadata: AnesthesiaRecoveryMetadata;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface AnesthesiaRecovery {
  id: string;
  patientId: string;
  encounterId: string | null;
  authorStaffId: string | null;
  recoveryType: 'anesthesia_recovery';
  title: string | null;
  body: string;
  status: string;
  signedAt: string | null;
  signedBy: string | null;
  amendedFromNoteId: string | null;
  confidential: boolean;
  metadata: AnesthesiaRecoveryMetadata;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAnesthesiaRecoveryDto {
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

  anesthesiaRecordId?: string | null;
  procedureId?: string | null;

  recoveryStatus?: string | null;
  recoveryPhase?: string | null;
  recoveryStart?: string | null;
  recoveryEnd?: string | null;
  recoveryLocation?: string | null;

  airwayStatus?: string | null;
  breathingStatus?: string | null;
  circulationStatus?: string | null;
  consciousnessStatus?: string | null;
  oxygenTherapy?: string | null;

  oxygenSaturation?: number | null;
  oxygenSaturationUnit?: string | null;

  respiratoryRate?: number | null;
  respiratoryRateUnit?: string | null;

  heartRate?: number | null;
  heartRateUnit?: string | null;

  systolicBloodPressure?: number | null;
  diastolicBloodPressure?: number | null;
  bloodPressureUnit?: string | null;

  temperature?: number | null;
  temperatureUnit?: string | null;

  painScore?: number | null;
  sedationScore?: number | null;
  nauseaScore?: number | null;

  neurologicalStatus?: string | null;
  woundStatus?: string | null;
  bleedingStatus?: string | null;

  urineOutputMl?: number | null;

  fluidBalanceSummary?: string | null;
  complications?: string | null;
  interventions?: string | null;
  responseToInterventions?: string | null;
  recoveryCriteria?: string | null;
  dischargeReadiness?: string | null;
  disposition?: string | null;
  handoverSummary?: string | null;
  followUpPlan?: string | null;
  specialInstructions?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdateAnesthesiaRecoveryDto {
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

  anesthesiaRecordId?: string | null;
  procedureId?: string | null;

  recoveryStatus?: string | null;
  recoveryPhase?: string | null;
  recoveryStart?: string | null;
  recoveryEnd?: string | null;
  recoveryLocation?: string | null;

  airwayStatus?: string | null;
  breathingStatus?: string | null;
  circulationStatus?: string | null;
  consciousnessStatus?: string | null;
  oxygenTherapy?: string | null;

  oxygenSaturation?: number | null;
  oxygenSaturationUnit?: string | null;

  respiratoryRate?: number | null;
  respiratoryRateUnit?: string | null;

  heartRate?: number | null;
  heartRateUnit?: string | null;

  systolicBloodPressure?: number | null;
  diastolicBloodPressure?: number | null;
  bloodPressureUnit?: string | null;

  temperature?: number | null;
  temperatureUnit?: string | null;

  painScore?: number | null;
  sedationScore?: number | null;
  nauseaScore?: number | null;

  neurologicalStatus?: string | null;
  woundStatus?: string | null;
  bleedingStatus?: string | null;

  urineOutputMl?: number | null;

  fluidBalanceSummary?: string | null;
  complications?: string | null;
  interventions?: string | null;
  responseToInterventions?: string | null;
  recoveryCriteria?: string | null;
  dischargeReadiness?: string | null;
  disposition?: string | null;
  handoverSummary?: string | null;
  followUpPlan?: string | null;
  specialInstructions?: string | null;

  metadata?: Record<string, unknown>;
}

export interface SearchAnesthesiaRecoveriesDto {
  patientId?: string;
  encounterId?: string;
  anesthesiaRecordId?: string;
  procedureId?: string;
  status?: string;
  authorStaffId?: string;
  recoveryStatus?: string;
  recoveryPhase?: string;
  recoveryLocation?: string;
  limit?: number;
  offset?: number;
}