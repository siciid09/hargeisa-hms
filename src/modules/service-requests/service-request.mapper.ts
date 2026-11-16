import type {
  ServiceRequest,
} from './service-request.types';

export interface ServiceRequestRow {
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
  requested_at: string | Date;
  scheduled_at: string | Date | null;
  reason: string | null;
  clinical_information: string | null;
  instructions: string | null;
  completed_at: string | Date | null;
  cancelled_at: string | Date | null;
  cancellation_reason: string | null;
  metadata: Record<string, unknown>;
  created_at: string | Date;
  updated_at: string | Date;
}

function mapDateTime(
  value: string | Date | null
): string | null {
  if (value == null) {
    return null;
  }

  return value instanceof Date
    ? value.toISOString()
    : value;
}

export function mapServiceRequestRowToDomain(
  row: ServiceRequestRow
): ServiceRequest {
  return {
    id: row.id,
    facilityId: row.facility_id,
    patientId: row.patient_id,
    encounterId: row.encounter_id,
    requestNumber: row.request_number,
    requestType: row.request_type,
    category: row.category,
    serviceCode: row.service_code,
    serviceName: row.service_name,
    status: row.status,
    intent: row.intent,
    priority: row.priority,
    requestedByStaffId:
      row.requested_by_staff_id,
    requestedDepartmentId:
      row.requested_department_id,
    performerDepartmentId:
      row.performer_department_id,
    performerStaffId:
      row.performer_staff_id,
    requestedAt:
      mapDateTime(row.requested_at)!,
    scheduledAt:
      mapDateTime(row.scheduled_at),
    reason: row.reason,
    clinicalInformation:
      row.clinical_information,
    instructions: row.instructions,
    completedAt:
      mapDateTime(row.completed_at),
    cancelledAt:
      mapDateTime(row.cancelled_at),
    cancellationReason:
      row.cancellation_reason,
    metadata:
      row.metadata ?? {},
    createdAt:
      mapDateTime(row.created_at)!,
    updatedAt:
      mapDateTime(row.updated_at)!,
  };
}