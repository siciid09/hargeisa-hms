export interface Appointment {
  id: string;
  facilityId: string;
  patientId: string;
  departmentId: string | null;
  providerStaffId: string | null;
  locationId: string | null;

  appointmentType: string | null;
  serviceCode: string | null;
  reason: string | null;

  status: string;
  priority: string | null;

  scheduledStart: string;
  scheduledEnd: string | null;

  arrivedAt: string | null;
  checkedInAt: string | null;

  cancelledAt: string | null;
  cancellationReason: string | null;

  createdBy: string | null;

  metadata: Record<string, unknown>;

  createdAt: string;
  updatedAt: string;

  patientName?: string | null;
  patientMedicalRecordNumber?: string | null;
  providerName?: string | null;
  departmentName?: string | null;
  facilityName?: string | null;
  locationName?: string | null;
  appointmentReference?: string | null;
  patientPhone?: string | null;
  patientEmail?: string | null;
  providerProfessionalTitle?: string | null;
}

export interface CreateAppointmentDTO {
  facilityId: string;
  patientId: string;

  departmentId: string;
  providerStaffId: string;
  locationId?: string | null;

  appointmentType?: string | null;
  serviceCode?: string | null;
  reason?: string | null;

  status?: string;
  priority?: string | null;

  scheduledStart: string;
  scheduledEnd: string;
  scheduledDate: string;

  arrivedAt?: string | null;
  checkedInAt?: string | null;

  cancelledAt?: string | null;
  cancellationReason?: string | null;

  createdBy?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdateAppointmentDTO {
  /** Reason for a reschedule or cancellation; not a column. */
  changeReason?: string;
  facilityId?: string;
  patientId?: string;

  departmentId?: string | null;
  providerStaffId?: string | null;
  locationId?: string | null;

  appointmentType?: string | null;
  serviceCode?: string | null;
  reason?: string | null;

  status?: string;
  priority?: string | null;

  scheduledStart?: string;
  scheduledEnd?: string | null;
  scheduledDate?: string;

  arrivedAt?: string | null;
  checkedInAt?: string | null;

  cancelledAt?: string | null;
  cancellationReason?: string | null;

  metadata?: Record<string, unknown>;
}

export interface AppointmentSearchDTO {
  facilityId?: string;
  patientId?: string;
  departmentId?: string;
  providerStaffId?: string;
  locationId?: string;

  appointmentType?: string;
  serviceCode?: string;

  status?: string;
  priority?: string;

  scheduledFrom?: string;
  scheduledTo?: string;
  scheduledOrder?: 'asc' | 'desc';

  q?: string;

  page: number;
  limit: number;
}

export interface AppointmentListResult {
  data: Appointment[];

  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface AppointmentFilters {
  statuses: string[];
  appointmentTypes: string[];
  timezone: string;
  todayCount: number;
  todayStatusCounts: { status: string; count: number }[];
}

export interface AppointmentHistoryEntry {
  id: string;
  action: string;
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  createdAt: string;
}

export interface AvailabilityRequest {
  providerStaffId: string;
  facilityId: string;
  departmentId: string;
  date: string;
  excludeAppointmentId?: string;
}

export interface AvailabilityResult {
  scheduleConfigured: boolean;
  slots: { start: string; end: string }[];
}
