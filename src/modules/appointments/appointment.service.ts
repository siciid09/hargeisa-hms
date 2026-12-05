import { APPOINTMENT_TYPES, changeReasonProblem } from '@/lib/appointment-types';
import { transaction } from '@/lib/database';
import { ConflictError, NotFoundError, UnauthorizedError, ValidationError } from '@/lib/errors';
import {
  appointmentAvailabilitySchema,
  appointmentSearchSchema,
  createAppointmentSchema,
  updateAppointmentSchema,
} from './appointment.validation';
import { mapAppointmentRowToDomain } from './appointment.mapper';
import * as repository from './appointment.repository';
import type {
  Appointment,
  AppointmentFilters,
  AppointmentHistoryEntry,
  AppointmentListResult,
  AvailabilityRequest,
  AvailabilityResult,
  CreateAppointmentDTO,
  UpdateAppointmentDTO,
} from './appointment.types';

function sameInstant(left: string, right: string) {
  return new Date(left).getTime() === new Date(right).getTime();
}

function matchesAvailableSlot(
  slots: { start: string; end: string; locationId: string | null }[],
  start: string,
  end: string,
  locationId?: string | null
) {
  return slots.some((slot) => sameInstant(slot.start, start)
    && sameInstant(slot.end, end)
    && slot.locationId === (locationId ?? null));
}

export async function createAppointmentService(
  organizationId: string,
  payload: unknown,
  authUserId: string
): Promise<Appointment> {
  const validation = createAppointmentSchema.safeParse(payload);
  if (!validation.success) {
    throw new ValidationError('Invalid appointment data.', validation.error.issues);
  }
  const data: CreateAppointmentDTO = validation.data;
  // An appointment type is required: First visit, Follow-up, Referral or Review of results.
  if (!data.appointmentType || !(APPOINTMENT_TYPES as readonly string[]).includes(data.appointmentType)) {
    throw new ValidationError('Choose the appointment type: First visit, Follow-up, Referral or Review of results.');
  }

  const appointmentId = await transaction(async (client) => {
    await repository.acquireProviderAppointmentLock(organizationId, data.providerStaffId, client);

    if (!await repository.facilityBelongsToOrganization(data.facilityId, organizationId, client)) {
      throw new NotFoundError('The selected facility was not found in this organization.');
    }
    if (!await repository.patientBelongsToOrganization(data.patientId, organizationId, client)) {
      throw new NotFoundError('The selected patient was not found in this organization.');
    }
    if (!await repository.departmentBelongsToFacility(data.departmentId, data.facilityId, organizationId, client)) {
      throw new NotFoundError('The selected department was not found in this facility.');
    }
    if (!await repository.staffBelongsToOrganization(data.providerStaffId, organizationId, client)) {
      throw new NotFoundError('The selected provider was not found in this organization.');
    }
    if (data.locationId && !await repository.locationBelongsToFacility(data.locationId, data.facilityId, organizationId, client)) {
      throw new NotFoundError('The selected location was not found in this facility.');
    }

    const availability = await repository.findAvailability(
      organizationId,
      data.providerStaffId,
      data.facilityId,
      data.departmentId,
      data.scheduledDate,
      null,
      client
    );
    if (availability.scheduleCount === 0) {
      throw new ValidationError('This provider has no configured schedule for the selected date.');
    }
    if (!matchesAvailableSlot(availability.slots, data.scheduledStart, data.scheduledEnd, data.locationId)) {
      throw new ConflictError('This appointment slot is no longer available. Please select another time.');
    }

    const appUserId = await repository.findAppUserIdByAuthUserId(authUserId, client);
    if (!appUserId) throw new UnauthorizedError('Your application account could not be resolved. Please sign in again.');
    const appointmentReference = await repository.nextAppointmentReference(organizationId, data.facilityId, client);
    const row = await repository.createAppointment({
      ...data,
      metadata: { ...data.metadata, appointmentReference },
    }, appUserId, client);
    await repository.writeAppointmentAuditLog(client, {
      organizationId,
      appUserId,
      appointmentId: row.id,
      patientId: row.patient_id,
      action: 'APPOINTMENT_CREATED',
      oldValues: null,
      newValues: {
        facilityId: row.facility_id,
        departmentId: row.department_id,
        providerStaffId: row.provider_staff_id,
        scheduledStart: row.scheduled_start,
        scheduledEnd: row.scheduled_end,
        status: row.status,
      },
    });
    return row.id;
  });

  return getAppointmentService(organizationId, appointmentId);
}

export async function getAppointmentScopeService(organizationId: string, appointmentId: string) {
  if (!appointmentId) throw new ValidationError('Appointment ID is required.');
  return repository.findAppointmentScope(appointmentId, organizationId);
}

export async function getAppointmentService(organizationId: string, appointmentId: string): Promise<Appointment> {
  if (!appointmentId) throw new ValidationError('Appointment ID is required.');
  const row = await repository.findAppointmentById(appointmentId, organizationId);
  if (!row) throw new NotFoundError(`Appointment '${appointmentId}' was not found in this organization.`);
  return mapAppointmentRowToDomain(row);
}

export async function searchAppointmentsService(
  organizationId: string,
  queryParams: unknown
): Promise<AppointmentListResult> {
  const validation = appointmentSearchSchema.safeParse(queryParams);
  if (!validation.success) throw new ValidationError('Invalid appointment search parameters.', validation.error.issues);

  const {
    facilityId, patientId, departmentId, providerStaffId, locationId,
    appointmentType, serviceCode, status, priority, scheduledFrom, scheduledTo, scheduledOrder, q, page, limit,
  } = validation.data;

  if (facilityId && !await repository.facilityBelongsToOrganization(facilityId, organizationId)) {
    throw new NotFoundError(`Facility '${facilityId}' was not found in this organization.`);
  }
  if (patientId && !await repository.patientBelongsToOrganization(patientId, organizationId)) {
    throw new NotFoundError(`Patient '${patientId}' was not found in this organization.`);
  }
  if (departmentId && facilityId && !await repository.departmentBelongsToFacility(departmentId, facilityId, organizationId)) {
    throw new NotFoundError(`Department '${departmentId}' was not found in this facility.`);
  }
  if (providerStaffId && !await repository.staffBelongsToOrganization(providerStaffId, organizationId)) {
    throw new NotFoundError(`Provider '${providerStaffId}' was not found in this organization.`);
  }
  if (locationId && facilityId && !await repository.locationBelongsToFacility(locationId, facilityId, organizationId)) {
    throw new NotFoundError(`Location '${locationId}' was not found in this facility.`);
  }

  const result = await repository.searchAppointments(organizationId, {
    facilityId, patientId, departmentId, providerStaffId, locationId,
    appointmentType, serviceCode, status, priority, scheduledFrom, scheduledTo, scheduledOrder, q,
    limit, offset: (page - 1) * limit,
  });

  return {
    data: result.rows.map(mapAppointmentRowToDomain),
    meta: {
      total: result.total,
      page,
      limit,
      totalPages: result.total === 0 ? 0 : Math.ceil(result.total / limit),
    },
  };
}

export async function getAppointmentFiltersService(organizationId: string): Promise<AppointmentFilters> {
  return repository.findAppointmentFilterValues(organizationId);
}

export async function getAppointmentHistoryService(
  organizationId: string,
  appointmentId: string
): Promise<AppointmentHistoryEntry[]> {
  if (!appointmentId) throw new ValidationError('Appointment ID is required.');
  const appointment = await repository.findAppointmentById(appointmentId, organizationId);
  if (!appointment) throw new NotFoundError(`Appointment '${appointmentId}' was not found in this organization.`);
  return repository.findAppointmentHistory(appointmentId, organizationId);
}

export async function updateAppointmentService(
  organizationId: string,
  appointmentId: string,
  payload: unknown,
  authUserId: string
): Promise<Appointment> {
  if (!appointmentId) throw new ValidationError('Appointment ID is required.');
  const validation = updateAppointmentSchema.safeParse(payload);
  if (!validation.success) throw new ValidationError('Invalid appointment update data.', validation.error.issues);
  const data: UpdateAppointmentDTO = validation.data;

  await transaction(async (client) => {
    const existing = await repository.findAppointmentById(appointmentId, organizationId, client);
    if (!existing) throw new NotFoundError(`Appointment '${appointmentId}' was not found in this organization.`);

    const statusChange = data.status !== undefined;
    const cancelling = data.status === 'cancelled';
    const rescheduling = data.facilityId !== undefined
      || data.departmentId !== undefined
      || data.providerStaffId !== undefined
      || data.scheduledStart !== undefined
      || data.scheduledEnd !== undefined;
    if (statusChange && rescheduling) throw new ValidationError('Change appointment status and reschedule in separate actions.');
    // Reschedule and cancel need a reason (backlog 2026-11-22c item 5).
    const changeReason = (data.changeReason ?? (cancelling ? data.cancellationReason : undefined) ?? '').trim();
    if ((cancelling || rescheduling) && changeReasonProblem(changeReason)) {
      throw new ValidationError(cancelling ? 'Give the reason for cancelling this appointment.' : 'Give the reason for moving this appointment.');
    }
    const currentStatus = existing.status.toLowerCase();
    const activeStatuses = ['booked', 'rescheduled', 'confirmed'];
    // Patient app (owner decision 2026-12-05): a patient's request is accepted (booked) or declined (cancelled) by reception.
    const validTransition = data.status === 'confirmed'
      ? ['booked', 'rescheduled'].includes(currentStatus)
      : data.status === 'booked'
        ? currentStatus === 'requested'
        : data.status === 'cancelled'
          ? [...activeStatuses, 'requested'].includes(currentStatus)
          : data.status === 'completed' || data.status === 'no_show'
            ? activeStatuses.includes(currentStatus)
            : true;
    if (statusChange && !validTransition) {
      throw new ConflictError(`An appointment with status '${existing.status}' cannot be changed to '${data.status}'.`);
    }
    if ((data.status === 'completed' || data.status === 'no_show') && new Date(existing.scheduled_start).getTime() > Date.now()) {
      throw new ValidationError('An appointment can be completed or marked no-show only after its scheduled start time.');
    }

    const targetFacilityId = data.facilityId ?? existing.facility_id;
    const targetPatientId = data.patientId ?? existing.patient_id;
    const targetDepartmentId = data.departmentId !== undefined ? data.departmentId : existing.department_id;
    const targetLocationId = data.locationId !== undefined ? data.locationId : existing.location_id;
    const targetProviderId = data.providerStaffId !== undefined ? data.providerStaffId : existing.provider_staff_id;

    if (!await repository.facilityBelongsToOrganization(targetFacilityId, organizationId, client)) {
      throw new NotFoundError('The selected facility was not found in this organization.');
    }
    if (!await repository.patientBelongsToOrganization(targetPatientId, organizationId, client)) {
      throw new NotFoundError('The selected patient was not found in this organization.');
    }
    if (targetDepartmentId && !await repository.departmentBelongsToFacility(targetDepartmentId, targetFacilityId, organizationId, client)) {
      throw new NotFoundError('The selected department was not found in this facility.');
    }
    if (targetProviderId && !await repository.staffBelongsToOrganization(targetProviderId, organizationId, client)) {
      throw new NotFoundError('The selected provider was not found in this organization.');
    }
    if (targetLocationId && !await repository.locationBelongsToFacility(targetLocationId, targetFacilityId, organizationId, client)) {
      throw new NotFoundError('The selected location was not found in this facility.');
    }

    const { changeReason: _changeReason, ...rest } = data;
    void _changeReason;
    const updateData: UpdateAppointmentDTO = { ...rest };
    if (cancelling) updateData.cancellationReason = changeReason;
    if (rescheduling) updateData.metadata = { ...(existing.metadata ?? {}), ...(data.metadata ?? {}), lastRescheduleReason: changeReason, lastRescheduledAt: new Date().toISOString() };
    if (rescheduling) {
      if (!activeStatuses.includes(currentStatus)) {
        throw new ConflictError('Only active appointments can be rescheduled.');
      }
      if (!targetProviderId || !targetDepartmentId || !data.scheduledDate || !data.scheduledStart || !data.scheduledEnd) {
        throw new ValidationError('Choose a provider schedule slot before rescheduling.');
      }

      const lockIds = [...new Set([existing.provider_staff_id, targetProviderId].filter((id): id is string => Boolean(id)))].sort();
      for (const staffId of lockIds) await repository.acquireProviderAppointmentLock(organizationId, staffId, client);

      const availability = await repository.findAvailability(
        organizationId, targetProviderId, targetFacilityId, targetDepartmentId,
        data.scheduledDate, appointmentId, client
      );
      if (availability.scheduleCount === 0) {
        throw new ValidationError('This provider has no configured schedule for the selected date.');
      }
      if (!matchesAvailableSlot(availability.slots, data.scheduledStart, data.scheduledEnd, data.locationId)) {
        throw new ConflictError('This appointment slot is no longer available. Please select another time.');
      }
      // Rescheduling updates the slot while preserving the existing workflow status.
    }

    if (cancelling) updateData.cancelledAt = new Date().toISOString();
    if (data.metadata && typeof existing.metadata?.appointmentReference === 'string') {
      updateData.metadata = { ...data.metadata, appointmentReference: existing.metadata.appointmentReference };
    }
    const appUserId = await repository.findAppUserIdByAuthUserId(authUserId, client);
    if (!appUserId) throw new UnauthorizedError('Your application account could not be resolved. Please sign in again.');
    const updated = await repository.updateAppointment(appointmentId, organizationId, updateData, client);
    if (!updated) throw new NotFoundError(`Appointment '${appointmentId}' was not found in this organization.`);

    await repository.writeAppointmentAuditLog(client, {
      organizationId,
      appUserId,
      appointmentId,
      patientId: updated.patient_id,
      action: data.status === 'booked' ? 'APPOINTMENT_REQUEST_ACCEPTED' : data.status === 'confirmed' ? 'APPOINTMENT_CONFIRMED'
        : data.status === 'completed' ? 'APPOINTMENT_COMPLETED'
          : data.status === 'no_show' ? 'APPOINTMENT_NO_SHOW'
            : cancelling ? 'APPOINTMENT_CANCELLED'
              : rescheduling ? 'APPOINTMENT_RESCHEDULED'
                : 'APPOINTMENT_UPDATED',
      oldValues: {
        facilityId: existing.facility_id,
        departmentId: existing.department_id,
        providerStaffId: existing.provider_staff_id,
        scheduledStart: existing.scheduled_start,
        scheduledEnd: existing.scheduled_end,
        status: existing.status,
      },
      newValues: {
        facilityId: updated.facility_id,
        departmentId: updated.department_id,
        providerStaffId: updated.provider_staff_id,
        scheduledStart: updated.scheduled_start,
        scheduledEnd: updated.scheduled_end,
        status: updated.status,
      },
    });
  });

  return getAppointmentService(organizationId, appointmentId);
}

export async function getAvailabilityService(
  organizationId: string,
  queryParams: unknown
): Promise<AvailabilityResult> {
  const validation = appointmentAvailabilitySchema.safeParse(queryParams);
  if (!validation.success) throw new ValidationError('Invalid availability request.', validation.error.issues);
  const request: AvailabilityRequest = validation.data;

  if (!await repository.facilityBelongsToOrganization(request.facilityId, organizationId)) {
    throw new NotFoundError('Facility was not found in this organization.');
  }
  if (!await repository.departmentBelongsToFacility(request.departmentId, request.facilityId, organizationId)) {
    throw new NotFoundError('Department was not found in this facility.');
  }
  if (!await repository.staffBelongsToOrganization(request.providerStaffId, organizationId)) {
    throw new NotFoundError('Provider was not found in this organization.');
  }

  if (request.excludeAppointmentId) {
    const appointment = await repository.findAppointmentById(request.excludeAppointmentId, organizationId);
    if (!appointment) throw new NotFoundError('Appointment was not found in this organization.');
    if (appointment.provider_staff_id !== request.providerStaffId) {
      throw new ValidationError('Only the appointment’s assigned provider can be excluded from availability.');
    }
  }

  const result = await repository.findAvailability(
    organizationId,
    request.providerStaffId,
    request.facilityId,
    request.departmentId,
    request.date,
    request.excludeAppointmentId ?? null
  );
  return { scheduleConfigured: result.scheduleCount > 0, slots: result.slots };
}
