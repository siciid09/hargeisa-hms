/**
 * 21A — Surgery Cases / Orders
 *
 * Backed by:
 * hms.service_requests
 *
 * Surgery records use:
 * request_type = 'surgery'
 */

export interface SurgeryCaseRow {
  id: string;
  facility_id: string;
  patient_id: string;
  encounter_id: string | null;
  request_number: string;
  request_type: string;
  category: string | null;
  service_code: string | null;
  service_name: string;
  status: string;
  intent: string;
  priority: string | null;
  requested_by_staff_id: string | null;
  requested_department_id: string | null;
  performer_department_id: string | null;
  performer_staff_id: string | null;
  requested_at: Date | string;
  scheduled_at: Date | string | null;
  reason: string | null;
  clinical_information: string | null;
  instructions: string | null;
  completed_at: Date | string | null;
  cancelled_at: Date | string | null;
  cancellation_reason: string | null;
  metadata: Record<string, unknown>;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface SurgeryCase {
  id: string;
  facilityId: string;
  patientId: string;
  encounterId: string | null;
  requestNumber: string;
  requestType: 'surgery';
  category: string | null;
  serviceCode: string | null;
  serviceName: string;
  status: string;
  intent: string;
  priority: string | null;
  requestedByStaffId: string | null;
  requestedDepartmentId: string | null;
  performerDepartmentId: string | null;
  performerStaffId: string | null;
  requestedAt: string;
  scheduledAt: string | null;
  reason: string | null;
  clinicalInformation: string | null;
  instructions: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSurgeryCaseDto {
  facilityId: string;
  patientId: string;
  encounterId?: string | null;

  requestNumber: string;

  category?: string | null;

  serviceCode?: string | null;

  serviceName: string;

  status?: string;

  intent?: string;

  priority?: string | null;

  requestedByStaffId?: string | null;

  requestedDepartmentId?: string | null;

  performerDepartmentId?: string | null;

  performerStaffId?: string | null;

  requestedAt?: string;

  scheduledAt?: string | null;

  reason?: string | null;

  clinicalInformation?: string | null;

  instructions?: string | null;

  completedAt?: string | null;

  cancelledAt?: string | null;

  cancellationReason?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdateSurgeryCaseDto {
  facilityId?: string;

  patientId?: string;

  encounterId?: string | null;

  requestNumber?: string;

  category?: string | null;

  serviceCode?: string | null;

  serviceName?: string;

  status?: string;

  intent?: string;

  priority?: string | null;

  requestedByStaffId?: string | null;

  requestedDepartmentId?: string | null;

  performerDepartmentId?: string | null;

  performerStaffId?: string | null;

  requestedAt?: string;

  scheduledAt?: string | null;

  reason?: string | null;

  clinicalInformation?: string | null;

  instructions?: string | null;

  completedAt?: string | null;

  cancelledAt?: string | null;

  cancellationReason?: string | null;

  metadata?: Record<string, unknown>;
}

export interface SearchSurgeryCasesDto {
  facilityId?: string;
  patientId?: string;
  encounterId?: string;
  requestNumber?: string;
  serviceCode?: string;
  serviceName?: string;
  status?: string;
  priority?: string;
  requestedByStaffId?: string;
  performerStaffId?: string;
  limit?: number;
  offset?: number;
}

export interface SurgeryCaseListResult {
  items: SurgeryCase[];
  total: number;
  limit: number;
  offset: number;
}