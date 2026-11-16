/**
 * 22B — Anesthesia Records
 *
 * Backed by:
 * hms.clinical_notes
 *
 * note_type = 'anesthesia_record'
 */

export interface AnesthesiaRecordMetadata {
  procedureId?: string | null;

  assessmentId?: string | null;

  recordStatus?: string | null;

  anesthesiaType?: string | null;

  anesthesiaStart?: string | null;

  anesthesiaEnd?: string | null;

  inductionTime?: string | null;

  airwayManagement?: string | null;

  airwayDevice?: string | null;

  airwayNotes?: string | null;

  ventilationMethod?: string | null;

  oxygenMethod?: string | null;

  monitoringSummary?: string | null;

  hemodynamicSummary?: string | null;

  fluidSummary?: string | null;

  bloodProductSummary?: string | null;

  estimatedBloodLossMl?: number | null;

  urineOutputMl?: number | null;

  medicationsSummary?: string | null;

  anestheticAgents?: string[] | null;

  analgesiaSummary?: string | null;

  muscleRelaxantUsed?: string | null;

  reversalAgent?: string | null;

  regionalBlock?: string | null;

  complications?: string | null;

  intraoperativeEvents?: string | null;

  patientConditionAtEnd?: string | null;

  disposition?: string | null;

  recoveryPlan?: string | null;

  postoperativeDestination?: string | null;

  [key: string]: unknown;
}

export interface AnesthesiaRecordRow {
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
  metadata: AnesthesiaRecordMetadata;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface AnesthesiaRecord {
  id: string;
  patientId: string;
  encounterId: string | null;
  authorStaffId: string | null;
  recordType: 'anesthesia_record';
  title: string | null;
  body: string;
  status: string;
  signedAt: string | null;
  signedBy: string | null;
  amendedFromNoteId: string | null;
  confidential: boolean;
  metadata: AnesthesiaRecordMetadata;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAnesthesiaRecordDto {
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

  assessmentId?: string | null;

  recordStatus?: string | null;

  anesthesiaType?: string | null;

  anesthesiaStart?: string | null;

  anesthesiaEnd?: string | null;

  inductionTime?: string | null;

  airwayManagement?: string | null;

  airwayDevice?: string | null;

  airwayNotes?: string | null;

  ventilationMethod?: string | null;

  oxygenMethod?: string | null;

  monitoringSummary?: string | null;

  hemodynamicSummary?: string | null;

  fluidSummary?: string | null;

  bloodProductSummary?: string | null;

  estimatedBloodLossMl?: number | null;

  urineOutputMl?: number | null;

  medicationsSummary?: string | null;

  anestheticAgents?: string[] | null;

  analgesiaSummary?: string | null;

  muscleRelaxantUsed?: string | null;

  reversalAgent?: string | null;

  regionalBlock?: string | null;

  complications?: string | null;

  intraoperativeEvents?: string | null;

  patientConditionAtEnd?: string | null;

  disposition?: string | null;

  recoveryPlan?: string | null;

  postoperativeDestination?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdateAnesthesiaRecordDto {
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

  assessmentId?: string | null;

  recordStatus?: string | null;

  anesthesiaType?: string | null;

  anesthesiaStart?: string | null;

  anesthesiaEnd?: string | null;

  inductionTime?: string | null;

  airwayManagement?: string | null;

  airwayDevice?: string | null;

  airwayNotes?: string | null;

  ventilationMethod?: string | null;

  oxygenMethod?: string | null;

  monitoringSummary?: string | null;

  hemodynamicSummary?: string | null;

  fluidSummary?: string | null;

  bloodProductSummary?: string | null;

  estimatedBloodLossMl?: number | null;

  urineOutputMl?: number | null;

  medicationsSummary?: string | null;

  anestheticAgents?: string[] | null;

  analgesiaSummary?: string | null;

  muscleRelaxantUsed?: string | null;

  reversalAgent?: string | null;

  regionalBlock?: string | null;

  complications?: string | null;

  intraoperativeEvents?: string | null;

  patientConditionAtEnd?: string | null;

  disposition?: string | null;

  recoveryPlan?: string | null;

  postoperativeDestination?: string | null;

  metadata?: Record<string, unknown>;
}

export interface SearchAnesthesiaRecordsDto {
  patientId?: string;

  encounterId?: string;

  procedureId?: string;

  assessmentId?: string;

  status?: string;

  authorStaffId?: string;

  recordStatus?: string;

  anesthesiaType?: string;

  limit?: number;

  offset?: number;
}