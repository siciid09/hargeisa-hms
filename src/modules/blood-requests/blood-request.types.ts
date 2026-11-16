/**
 * 17D — Blood Requests
 * Database table: hms.blood_requests
 */

export interface BloodRequestRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  requested_by_staff_id: string | null;
  requested_at: Date | string;
  component_type: string;
  blood_group: string | null;
  rhesus_factor: string | null;
  quantity_units: number;
  priority: string | null;
  reason: string | null;
  status: string;
  approved_by_staff_id: string | null;
  approved_at: Date | string | null;
  metadata: Record<string, unknown>;
}

export interface BloodRequest {
  id: string;
  patientId: string;
  encounterId: string | null;
  requestedByStaffId: string | null;
  requestedAt: string;
  componentType: string;
  bloodGroup: string | null;
  rhesusFactor: string | null;
  quantityUnits: number;
  priority: string | null;
  reason: string | null;
  status: string;
  approvedByStaffId: string | null;
  approvedAt: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateBloodRequestDto {
  patientId: string;
  encounterId?: string | null;
  requestedByStaffId?: string | null;
  requestedAt?: string;
  componentType: string;
  bloodGroup?: string | null;
  rhesusFactor?: string | null;
  quantityUnits?: number;
  priority?: string | null;
  reason?: string | null;
  status?: string;
  approvedByStaffId?: string | null;
  approvedAt?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateBloodRequestDto {
  patientId?: string;
  encounterId?: string | null;
  requestedByStaffId?: string | null;
  requestedAt?: string;
  componentType?: string;
  bloodGroup?: string | null;
  rhesusFactor?: string | null;
  quantityUnits?: number;
  priority?: string | null;
  reason?: string | null;
  status?: string;
  approvedByStaffId?: string | null;
  approvedAt?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SearchBloodRequestsDto {
  patientId?: string;
  encounterId?: string;
  requestedByStaffId?: string;
  componentType?: string;
  bloodGroup?: string;
  rhesusFactor?: string;
  priority?: string;
  status?: string;
  approvedByStaffId?: string;
  limit?: number;
  offset?: number;
}

export interface BloodRequestListResult {
  items: BloodRequest[];
  total: number;
  limit: number;
  offset: number;
}