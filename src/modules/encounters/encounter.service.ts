import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createEncounterSchema,
  updateEncounterSchema,
  encounterSearchSchema,
} from './encounter.validation';

import {
  mapEncounterRowToDomain,
} from './encounter.mapper';

import * as repository
  from './encounter.repository';

import type {
  Encounter,
  EncounterListResult,
  CreateEncounterDTO,
  UpdateEncounterDTO,
} from './encounter.types';

function validateEncounterTransition(
  currentStatus: string,
  nextStatus: string
): void {
  if (
    currentStatus === nextStatus
  ) {
    return;
  }

  const allowedTransitions: Record<
    string,
    string[]
  > = {
    planned: [
      'in_progress',
      'cancelled',
    ],
    in_progress: [
      'completed',
      'cancelled',
    ],
    completed: [],
    cancelled: [],
  };

  const allowed =
    allowedTransitions[
      currentStatus
    ] ?? [];

  if (
    !allowed.includes(nextStatus)
  ) {
    throw new ValidationError(
      `Invalid encounter status transition from '${currentStatus}' to '${nextStatus}'.`
    );
  }
}

function normalizeLifecycleUpdate(
  existing: {
    status: string;
    started_at: string | Date | null;
    ended_at: string | Date | null;
  },
  data: UpdateEncounterDTO
): UpdateEncounterDTO {
  const nextStatus =
    data.status ??
    existing.status;

  const update: UpdateEncounterDTO =
    {
      ...data,
    };

  if (
    nextStatus === 'in_progress' &&
    data.startedAt === undefined &&
    existing.started_at === null
  ) {
    update.startedAt =
      new Date().toISOString();
  }

  if (
    nextStatus === 'completed'
  ) {
    if (
      data.startedAt === undefined &&
      existing.started_at === null
    ) {
      update.startedAt =
        new Date().toISOString();
    }

    if (
      data.endedAt === undefined &&
      existing.ended_at === null
    ) {
      update.endedAt =
        new Date().toISOString();
    }
  }

  if (
    nextStatus === 'planned'
  ) {
    if (
      data.status !== undefined &&
      data.status !== existing.status
    ) {
      update.startedAt = null;
      update.endedAt = null;
    }
  }

  if (
    nextStatus === 'cancelled'
  ) {
    if (
      data.status !== undefined &&
      data.status !== existing.status &&
      data.endedAt === undefined
    ) {
      update.endedAt =
        new Date().toISOString();
    }
  }

  return update;
}

function validateLifecycleTimestamps(
  status: string,
  startedAt: string | null,
  endedAt: string | null
): void {
  if (
    status === 'planned'
  ) {
    if (
      startedAt !== null ||
      endedAt !== null
    ) {
      throw new ValidationError(
        'A planned encounter cannot have startedAt or endedAt.'
      );
    }

    return;
  }

  if (
    status === 'in_progress'
  ) {
    if (endedAt !== null) {
      throw new ValidationError(
        'An in-progress encounter cannot have endedAt.'
      );
    }

    return;
  }

  if (
    status === 'completed'
  ) {
    if (
      startedAt === null ||
      endedAt === null
    ) {
      throw new ValidationError(
        'A completed encounter must have both startedAt and endedAt.'
      );
    }

    const started =
      new Date(startedAt);

    const ended =
      new Date(endedAt);

    if (
      started > ended
    ) {
      throw new ValidationError(
        'startedAt must be earlier than or equal to endedAt.'
      );
    }
  }
}

export async function createEncounterService(
  organizationId: string,
  payload: unknown,
  authUserId: string
): Promise<Encounter> {
  const validation =
    createEncounterSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid encounter data.',
      validation.error.issues
    );
  }

  const data: CreateEncounterDTO =
    validation.data;

  const facilityExists =
    await repository.facilityBelongsToOrganization(
      data.facilityId,
      organizationId
    );

  if (!facilityExists) {
    throw new NotFoundError(
      `Facility '${data.facilityId}' was not found in this organization.`
    );
  }

  const patientExists =
    await repository.patientBelongsToOrganization(
      data.patientId,
      organizationId
    );

  if (!patientExists) {
    throw new NotFoundError(
      `Patient '${data.patientId}' was not found in this organization.`
    );
  }

  if (
    data.departmentId
  ) {
    const departmentExists =
      await repository.departmentBelongsToFacility(
        data.departmentId,
        data.facilityId,
        organizationId
      );

    if (!departmentExists) {
      throw new NotFoundError(
        `Department '${data.departmentId}' was not found in this facility.`
      );
    }
  }

  if (
    data.locationId
  ) {
    const locationExists =
      await repository.locationBelongsToFacility(
        data.locationId,
        data.facilityId,
        organizationId
      );

    if (!locationExists) {
      throw new NotFoundError(
        `Location '${data.locationId}' was not found in this facility.`
      );
    }
  }

  if (
    data.attendingStaffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        data.attendingStaffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Staff '${data.attendingStaffId}' was not found in this organization.`
      );
    }
  }

  if (
    data.appointmentId
  ) {
    const appointmentExists =
      await repository.appointmentMatchesOrganizationAndPatient(
        data.appointmentId,
        data.patientId,
        organizationId
      );

    if (!appointmentExists) {
      throw new NotFoundError(
        `Appointment '${data.appointmentId}' was not found for this patient in this organization.`
      );
    }

    const appointmentFacilityMatches =
      await repository.appointmentMatchesFacility(
        data.appointmentId,
        data.facilityId,
        organizationId
      );

    if (!appointmentFacilityMatches) {
      throw new ValidationError(
        'The appointment does not belong to the selected facility.'
      );
    }
  }

  validateLifecycleTimestamps(
    data.status ?? 'planned',
    data.startedAt ?? null,
    data.endedAt ?? null
  );

  let createdByAppUserId:
    string | null = null;

  if (authUserId) {
    createdByAppUserId =
      await repository.findAppUserIdByAuthUserId(
        authUserId
      );
  }

  const encounterNumber =
    data.encounterNumber ??
    await repository.nextEncounterNumber(
      organizationId,
      data.facilityId
    );

  const row =
    await repository.createEncounter(
      data,
      createdByAppUserId,
      encounterNumber
    );

  return mapEncounterRowToDomain(
    row
  );
}

export async function getEncounterScopeService(
  organizationId: string,
  encounterId: string
) {
  if (!encounterId) {
    throw new ValidationError(
      'Encounter ID is required.'
    );
  }

  return repository.findEncounterScope(
    encounterId,
    organizationId
  );
}

export async function getEncounterService(
  organizationId: string,
  encounterId: string
): Promise<Encounter> {
  if (!encounterId) {
    throw new ValidationError(
      'Encounter ID is required.'
    );
  }

  const row =
    await repository.findEncounterById(
      encounterId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Encounter '${encounterId}' was not found in this organization.`
    );
  }

  return mapEncounterRowToDomain(
    row
  );
}

export async function searchEncountersService(
  organizationId: string,
  queryParams: unknown
): Promise<EncounterListResult> {
  const validation =
    encounterSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid encounter search parameters.',
      validation.error.issues
    );
  }

  const {
    facilityId,
    patientId,
    appointmentId,
    departmentId,
    locationId,
    attendingStaffId,
    encounterNumber,
    encounterType,
    serviceType,
    status,
    priority,
    startedFrom,
    startedTo,
    q,
    page,
    limit,
  } = validation.data;

  if (
    facilityId
  ) {
    const facilityExists =
      await repository.facilityBelongsToOrganization(
        facilityId,
        organizationId
      );

    if (!facilityExists) {
      throw new NotFoundError(
        `Facility '${facilityId}' was not found in this organization.`
      );
    }
  }

  if (
    patientId
  ) {
    const patientExists =
      await repository.patientBelongsToOrganization(
        patientId,
        organizationId
      );

    if (!patientExists) {
      throw new NotFoundError(
        `Patient '${patientId}' was not found in this organization.`
      );
    }
  }

  if (
    departmentId &&
    facilityId
  ) {
    const departmentExists =
      await repository.departmentBelongsToFacility(
        departmentId,
        facilityId,
        organizationId
      );

    if (!departmentExists) {
      throw new NotFoundError(
        `Department '${departmentId}' was not found in this facility.`
      );
    }
  }

  if (
    locationId &&
    facilityId
  ) {
    const locationExists =
      await repository.locationBelongsToFacility(
        locationId,
        facilityId,
        organizationId
      );

    if (!locationExists) {
      throw new NotFoundError(
        `Location '${locationId}' was not found in this facility.`
      );
    }
  }

  if (
    attendingStaffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        attendingStaffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Staff '${attendingStaffId}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchEncounters(
      organizationId,
      {
        facilityId,
        patientId,
        appointmentId,
        departmentId,
        locationId,
        attendingStaffId,
        encounterNumber,
        encounterType,
        serviceType,
        status,
        priority,
        startedFrom,
        startedTo,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapEncounterRowToDomain
      ),
    meta: {
      total: result.total,
      page,
      limit,
      totalPages:
        result.total === 0
          ? 0
          : Math.ceil(
              result.total / limit
            ),
    },
  };
}

export async function updateEncounterService(
  organizationId: string,
  encounterId: string,
  payload: unknown
): Promise<Encounter> {
  if (!encounterId) {
    throw new ValidationError(
      'Encounter ID is required.'
    );
  }

  const validation =
    updateEncounterSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid encounter update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findEncounterById(
      encounterId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Encounter '${encounterId}' was not found in this organization.`
    );
  }

  const data: UpdateEncounterDTO =
    validation.data;

  const nextStatus =
    data.status ??
    existing.status;

  validateEncounterTransition(
    existing.status,
    nextStatus
  );

  const targetFacilityId =
    data.facilityId ??
    existing.facility_id;

  const targetPatientId =
    data.patientId ??
    existing.patient_id;

  const targetAppointmentId =
    data.appointmentId !== undefined
      ? data.appointmentId
      : existing.appointment_id;

  const targetDepartmentId =
    data.departmentId !== undefined
      ? data.departmentId
      : existing.department_id;

  const targetLocationId =
    data.locationId !== undefined
      ? data.locationId
      : existing.location_id;

  const targetAttendingStaffId =
    data.attendingStaffId !== undefined
      ? data.attendingStaffId
      : existing.attending_staff_id;

  const facilityExists =
    await repository.facilityBelongsToOrganization(
      targetFacilityId,
      organizationId
    );

  if (!facilityExists) {
    throw new NotFoundError(
      `Facility '${targetFacilityId}' was not found in this organization.`
    );
  }

  const patientExists =
    await repository.patientBelongsToOrganization(
      targetPatientId,
      organizationId
    );

  if (!patientExists) {
    throw new NotFoundError(
      `Patient '${targetPatientId}' was not found in this organization.`
    );
  }

  if (
    targetDepartmentId
  ) {
    const departmentExists =
      await repository.departmentBelongsToFacility(
        targetDepartmentId,
        targetFacilityId,
        organizationId
      );

    if (!departmentExists) {
      throw new NotFoundError(
        `Department '${targetDepartmentId}' was not found in this facility.`
      );
    }
  }

  if (
    targetLocationId
  ) {
    const locationExists =
      await repository.locationBelongsToFacility(
        targetLocationId,
        targetFacilityId,
        organizationId
      );

    if (!locationExists) {
      throw new NotFoundError(
        `Location '${targetLocationId}' was not found in this facility.`
      );
    }
  }

  if (
    targetAttendingStaffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        targetAttendingStaffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Staff '${targetAttendingStaffId}' was not found in this organization.`
      );
    }
  }

  if (
    targetAppointmentId
  ) {
    const appointmentExists =
      await repository.appointmentMatchesOrganizationAndPatient(
        targetAppointmentId,
        targetPatientId,
        organizationId
      );

    if (!appointmentExists) {
      throw new NotFoundError(
        `Appointment '${targetAppointmentId}' was not found for this patient in this organization.`
      );
    }

    const appointmentFacilityMatches =
      await repository.appointmentMatchesFacility(
        targetAppointmentId,
        targetFacilityId,
        organizationId
      );

    if (!appointmentFacilityMatches) {
      throw new ValidationError(
        'The appointment does not belong to the selected facility.'
      );
    }
  }

  const normalizedData =
    normalizeLifecycleUpdate(
      existing,
      data
    );

  const lifecycleStatus =
    normalizedData.status ??
    existing.status;

  let lifecycleStartedAt:
    string | null;

  if (
    normalizedData.startedAt !== undefined
  ) {
    lifecycleStartedAt =
      normalizedData.startedAt;
  } else if (
    existing.started_at instanceof Date
  ) {
    lifecycleStartedAt =
      existing.started_at.toISOString();
  } else {
    lifecycleStartedAt =
      existing.started_at;
  }

  let lifecycleEndedAt:
    string | null;

  if (
    normalizedData.endedAt !== undefined
  ) {
    lifecycleEndedAt =
      normalizedData.endedAt;
  } else if (
    existing.ended_at instanceof Date
  ) {
    lifecycleEndedAt =
      existing.ended_at.toISOString();
  } else {
    lifecycleEndedAt =
      existing.ended_at;
  }

  validateLifecycleTimestamps(
    lifecycleStatus,
    lifecycleStartedAt,
    lifecycleEndedAt
  );

  const row =
    await repository.updateEncounter(
      encounterId,
      organizationId,
      normalizedData
    );

  if (!row) {
    throw new NotFoundError(
      `Encounter '${encounterId}' was not found in this organization.`
    );
  }

  return mapEncounterRowToDomain(
    row
  );
}