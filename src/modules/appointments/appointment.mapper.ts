import type {
  Appointment,
} from './appointment.types';

export interface AppointmentRow {
  id: string;

  facility_id: string;
  patient_id: string;

  department_id: string | null;
  provider_staff_id: string | null;
  location_id: string | null;

  appointment_type: string | null;
  service_code: string | null;
  reason: string | null;

  status: string;
  priority: string | null;

  scheduled_start: string | Date;
  scheduled_end: string | Date | null;

  arrived_at: string | Date | null;
  checked_in_at: string | Date | null;

  cancelled_at: string | Date | null;
  cancellation_reason: string | null;

  created_by: string | null;

  metadata: Record<string, unknown> | null;

  created_at: string | Date;
  updated_at: string | Date;

  patient_name?: string | null;
  patient_medical_record_number?: string | null;
  provider_name?: string | null;
  department_name?: string | null;
  facility_name?: string | null;
  location_name?: string | null;
  patient_phone?: string | null;
  patient_email?: string | null;
  provider_professional_title?: string | null;
}

function mapDateTimeValue(
  value: string | Date | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

export function mapAppointmentRowToDomain(
  row: AppointmentRow
): Appointment {
  return {
    id:
      row.id,

    facilityId:
      row.facility_id,

    patientId:
      row.patient_id,

    departmentId:
      row.department_id,

    providerStaffId:
      row.provider_staff_id,

    locationId:
      row.location_id,

    appointmentType:
      row.appointment_type,

    serviceCode:
      row.service_code,

    reason:
      row.reason,

    status:
      row.status,

    priority:
      row.priority,

    scheduledStart:
      row.scheduled_start instanceof Date
        ? row.scheduled_start.toISOString()
        : row.scheduled_start,

    scheduledEnd:
      mapDateTimeValue(
        row.scheduled_end
      ),

    arrivedAt:
      mapDateTimeValue(
        row.arrived_at
      ),

    checkedInAt:
      mapDateTimeValue(
        row.checked_in_at
      ),

    cancelledAt:
      mapDateTimeValue(
        row.cancelled_at
      ),

    cancellationReason:
      row.cancellation_reason,

    createdBy:
      row.created_by,

    metadata:
      row.metadata ?? {},

    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : row.created_at,

    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : row.updated_at,

    patientName: row.patient_name,
    patientMedicalRecordNumber: row.patient_medical_record_number,
    providerName: row.provider_name,
    departmentName: row.department_name,
    facilityName: row.facility_name,
    locationName: row.location_name,
    appointmentReference: typeof row.metadata?.appointmentReference === 'string' ? row.metadata.appointmentReference : null,
    patientPhone: row.patient_phone,
    patientEmail: row.patient_email,
    providerProfessionalTitle: row.provider_professional_title,
  };
}

export const mapAppointmentRowToAppointment =
  mapAppointmentRowToDomain;
