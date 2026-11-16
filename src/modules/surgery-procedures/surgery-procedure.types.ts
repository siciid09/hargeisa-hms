/**
 * 21D — Procedures / Operations
 *
 * Database table:
 * hms.procedures
 */

export interface SurgeryProcedureRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  service_request_id: string | null;
  code_system: string | null;
  code: string | null;
  name: string;
  status: string;
  performed_start: Date | string | null;
  performed_end: Date | string | null;
  performer_staff_id: string | null;
  location_id: string | null;
  reason: string | null;
  outcome: string | null;
  complications: string | null;
  note: string | null;
  metadata: Record<string, unknown>;
}

export interface SurgeryProcedure {
  id: string;
  patientId: string;
  encounterId: string | null;
  serviceRequestId: string | null;
  codeSystem: string | null;
  code: string | null;
  name: string;
  status: string;
  performedStart: string | null;
  performedEnd: string | null;
  performerStaffId: string | null;
  locationId: string | null;
  reason: string | null;
  outcome: string | null;
  complications: string | null;
  note: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateSurgeryProcedureDto {
  patientId: string;

  encounterId?: string | null;

  /**
   * For 21D this normally points to the
   * 21A surgery service_request.
   */
  serviceRequestId?: string | null;

  codeSystem?: string | null;

  code?: string | null;

  name: string;

  status?: string;

  performedStart?: string | null;

  performedEnd?: string | null;

  performerStaffId?: string | null;

  /**
   * For surgery this can be the 21C theatre
   * represented by hms.locations.
   */
  locationId?: string | null;

  reason?: string | null;

  outcome?: string | null;

  complications?: string | null;

  note?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdateSurgeryProcedureDto {
  patientId?: string;

  encounterId?: string | null;

  serviceRequestId?: string | null;

  codeSystem?: string | null;

  code?: string | null;

  name?: string;

  status?: string;

  performedStart?: string | null;

  performedEnd?: string | null;

  performerStaffId?: string | null;

  locationId?: string | null;

  reason?: string | null;

  outcome?: string | null;

  complications?: string | null;

  note?: string | null;

  metadata?: Record<string, unknown>;
}

export interface SearchSurgeryProceduresDto {
  patientId?: string;
  encounterId?: string;
  serviceRequestId?: string;
  code?: string;
  name?: string;
  status?: string;
  performerStaffId?: string;
  locationId?: string;
  limit?: number;
  offset?: number;
}