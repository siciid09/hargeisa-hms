import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createEmergencyEventSchema,
  updateEmergencyEventSchema,
  emergencyEventSearchSchema,
} from './emergency-event.validation';

import {
  mapEmergencyEventRowToDomain,
} from './emergency-event.mapper';

import * as repository
  from './emergency-event.repository';

import type {
  CreateEmergencyEventDTO,
  EmergencyEvent,
  EmergencyEventListResult,
} from './emergency-event.types';

export async function createEmergencyEventService(
  organizationId: string,
  payload: unknown
): Promise<EmergencyEvent> {
  const validation =
    createEmergencyEventSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid emergency event data.',
      validation.error.issues
    );
  }

  const data:
    CreateEmergencyEventDTO =
      validation.data;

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

  const encounterExists =
    await repository.encounterBelongsToOrganization(
      data.encounterId,
      organizationId
    );

  if (!encounterExists) {
    throw new NotFoundError(
      `Encounter '${data.encounterId}' was not found in this organization.`
    );
  }

  const matches =
    await repository.encounterMatchesPatient(
      data.encounterId,
      data.patientId,
      organizationId
    );

  if (!matches) {
    throw new ValidationError(
      'The encounter does not belong to the selected patient.'
    );
  }

  if (
    data.leadStaffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        data.leadStaffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Lead staff '${data.leadStaffId}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.createEmergencyEvent(
      data
    );

  return mapEmergencyEventRowToDomain(
    row
  );
}

export async function getEmergencyEventService(
  organizationId: string,
  emergencyEventId: string
): Promise<EmergencyEvent> {
  if (!emergencyEventId) {
    throw new ValidationError(
      'Emergency event ID is required.'
    );
  }

  const row =
    await repository.findEmergencyEventById(
      emergencyEventId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Emergency event '${emergencyEventId}' was not found in this organization.`
    );
  }

  return mapEmergencyEventRowToDomain(
    row
  );
}

export async function searchEmergencyEventsService(
  organizationId: string,
  queryParams: unknown,
  routeEncounterId?: string
): Promise<EmergencyEventListResult> {
  const validation =
    emergencyEventSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid emergency event search parameters.',
      validation.error.issues
    );
  }

  const {
    encounterId,
    patientId,
    eventType,
    severity,
    leadStaffId,
    startedFrom,
    startedTo,
    q,
    page,
    limit,
  } = validation.data;

  if (
    routeEncounterId &&
    encounterId &&
    routeEncounterId !== encounterId
  ) {
    throw new ValidationError(
      'Encounter ID in the query does not match the route encounter ID.'
    );
  }

  const targetEncounterId =
    routeEncounterId ??
    encounterId;

  if (
    targetEncounterId
  ) {
    const encounterExists =
      await repository.encounterBelongsToOrganization(
        targetEncounterId,
        organizationId
      );

    if (!encounterExists) {
      throw new NotFoundError(
        `Encounter '${targetEncounterId}' was not found in this organization.`
      );
    }
  }

  if (patientId) {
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
    targetEncounterId &&
    patientId
  ) {
    if (
      !(await repository.encounterMatchesPatient(
        targetEncounterId,
        patientId,
        organizationId
      ))
    ) {
      throw new ValidationError(
        'The encounter does not belong to the selected patient.'
      );
    }
  }

  if (
    leadStaffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        leadStaffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Lead staff '${leadStaffId}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) *
    limit;

  const result =
    await repository.searchEmergencyEvents(
      organizationId,
      {
        encounterId:
          targetEncounterId,
        patientId,
        eventType,
        severity,
        leadStaffId,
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
        mapEmergencyEventRowToDomain
      ),

    meta: {
      total:
        result.total,
      page,
      limit,
      totalPages:
        result.total === 0
          ? 0
          : Math.ceil(
              result.total /
                limit
            ),
    },
  };
}

export async function updateEmergencyEventService(
  organizationId: string,
  emergencyEventId: string,
  payload: unknown
): Promise<EmergencyEvent> {
  const validation =
    updateEmergencyEventSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid emergency event update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findEmergencyEventById(
      emergencyEventId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Emergency event '${emergencyEventId}' was not found in this organization.`
    );
  }

  const data =
    validation.data;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const encounterId =
    data.encounterId !==
    undefined
      ? data.encounterId
      : existing.encounter_id;

  if (
    !(await repository.patientBelongsToOrganization(
      patientId,
      organizationId
    ))
  ) {
    throw new NotFoundError(
      `Patient '${patientId}' was not found in this organization.`
    );
  }

  if (
    !(await repository.encounterBelongsToOrganization(
      encounterId,
      organizationId
    ))
  ) {
    throw new NotFoundError(
      `Encounter '${encounterId}' was not found in this organization.`
    );
  }

  if (
    !(await repository.encounterMatchesPatient(
      encounterId,
      patientId,
      organizationId
    ))
  ) {
    throw new ValidationError(
      'The encounter does not belong to the selected patient.'
    );
  }

  if (
    data.leadStaffId
  ) {
    if (
      !(await repository.staffBelongsToOrganization(
        data.leadStaffId,
        organizationId
      ))
    ) {
      throw new NotFoundError(
        `Lead staff '${data.leadStaffId}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.updateEmergencyEvent(
      emergencyEventId,
      organizationId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Emergency event '${emergencyEventId}' was not found in this organization.`
    );
  }

  return mapEmergencyEventRowToDomain(
    row
  );
}

export async function deleteEmergencyEventService(
  organizationId: string,
  emergencyEventId: string
): Promise<EmergencyEvent> {
  const existing =
    await repository.findEmergencyEventById(
      emergencyEventId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Emergency event '${emergencyEventId}' was not found in this organization.`
    );
  }

  const row =
    await repository.deleteEmergencyEvent(
      emergencyEventId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Emergency event '${emergencyEventId}' was not found in this organization.`
    );
  }

  return mapEmergencyEventRowToDomain(
    row
  );
}

export async function getEmergencyEventScopeService(
  organizationId: string,
  emergencyEventId: string
) {
  return repository.findEmergencyEventScope(
    emergencyEventId,
    organizationId
  );
}