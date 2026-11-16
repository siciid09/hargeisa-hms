import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createQueueEntrySchema,
  updateQueueEntrySchema,
  queueEntrySearchSchema,
} from './queue-entry.validation';

import {
  mapQueueEntryRowToDomain,
} from './queue-entry.mapper';

import * as repository
  from './queue-entry.repository';

import type {
  QueueEntry,
  QueueEntryListResult,
  CreateQueueEntryDTO,
  UpdateQueueEntryDTO,
} from './queue-entry.types';

export async function createQueueEntryService(
  organizationId: string,
  payload: unknown
): Promise<QueueEntry> {
  const validation =
    createQueueEntrySchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid queue entry data.',
      validation.error.issues
    );
  }

  const data: CreateQueueEntryDTO =
    validation.data;

  const queueExists =
    await repository.queueBelongsToOrganization(
      data.queueId,
      organizationId
    );

  if (!queueExists) {
    throw new NotFoundError(
      `Queue '${data.queueId}' was not found in this organization.`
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

    const appointmentQueueMatches =
      await repository.appointmentMatchesQueue(
        data.appointmentId,
        data.queueId,
        organizationId
      );

    if (!appointmentQueueMatches) {
      throw new ValidationError(
        'The appointment does not belong to the facility associated with this queue.'
      );
    }
  }

  if (
    data.encounterId
  ) {
    const encounterExists =
      await repository.encounterMatchesOrganizationAndPatient(
        data.encounterId,
        data.patientId,
        organizationId
      );

    if (!encounterExists) {
      throw new NotFoundError(
        `Encounter '${data.encounterId}' was not found for this patient in this organization.`
      );
    }

    const encounterQueueMatches =
      await repository.encounterMatchesQueue(
        data.encounterId,
        data.queueId,
        organizationId
      );

    if (!encounterQueueMatches) {
      throw new ValidationError(
        'The encounter does not belong to the facility associated with this queue.'
      );
    }
  }

  const row =
    await repository.createQueueEntry(
      data
    );

  return mapQueueEntryRowToDomain(
    row
  );
}

export async function getQueueEntryService(
  organizationId: string,
  queueEntryId: string
): Promise<QueueEntry> {
  if (!queueEntryId) {
    throw new ValidationError(
      'Queue entry ID is required.'
    );
  }

  const row =
    await repository.findQueueEntryById(
      queueEntryId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Queue entry '${queueEntryId}' was not found in this organization.`
    );
  }

  return mapQueueEntryRowToDomain(
    row
  );
}

export async function searchQueueEntriesService(
  organizationId: string,
  queryParams: unknown
): Promise<QueueEntryListResult> {
  const validation =
    queueEntrySearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid queue entry search parameters.',
      validation.error.issues
    );
  }

  const {
    queueId,
    patientId,
    appointmentId,
    encounterId,
    status,
    priority,
    page,
    limit,
  } = validation.data;

  if (
    queueId
  ) {
    const queueExists =
      await repository.queueBelongsToOrganization(
        queueId,
        organizationId
      );

    if (!queueExists) {
      throw new NotFoundError(
        `Queue '${queueId}' was not found in this organization.`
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
    appointmentId &&
    patientId
  ) {
    const appointmentExists =
      await repository.appointmentMatchesOrganizationAndPatient(
        appointmentId,
        patientId,
        organizationId
      );

    if (!appointmentExists) {
      throw new NotFoundError(
        `Appointment '${appointmentId}' was not found for this patient in this organization.`
      );
    }
  }

  if (
    encounterId &&
    patientId
  ) {
    const encounterExists =
      await repository.encounterMatchesOrganizationAndPatient(
        encounterId,
        patientId,
        organizationId
      );

    if (!encounterExists) {
      throw new NotFoundError(
        `Encounter '${encounterId}' was not found for this patient in this organization.`
      );
    }
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchQueueEntries(
      organizationId,
      {
        queueId,
        patientId,
        appointmentId,
        encounterId,
        status,
        priority,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapQueueEntryRowToDomain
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

export async function updateQueueEntryService(
  organizationId: string,
  queueEntryId: string,
  payload: unknown
): Promise<QueueEntry> {
  if (!queueEntryId) {
    throw new ValidationError(
      'Queue entry ID is required.'
    );
  }

  const validation =
    updateQueueEntrySchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid queue entry update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findQueueEntryById(
      queueEntryId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Queue entry '${queueEntryId}' was not found in this organization.`
    );
  }

  const data: UpdateQueueEntryDTO =
    validation.data;

  const targetQueueId =
    data.queueId ??
    existing.queue_id;

  const targetPatientId =
    data.patientId ??
    existing.patient_id;

  const targetAppointmentId =
    data.appointmentId !== undefined
      ? data.appointmentId
      : existing.appointment_id;

  const targetEncounterId =
    data.encounterId !== undefined
      ? data.encounterId
      : existing.encounter_id;

  const queueExists =
    await repository.queueBelongsToOrganization(
      targetQueueId,
      organizationId
    );

  if (!queueExists) {
    throw new NotFoundError(
      `Queue '${targetQueueId}' was not found in this organization.`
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

    const appointmentQueueMatches =
      await repository.appointmentMatchesQueue(
        targetAppointmentId,
        targetQueueId,
        organizationId
      );

    if (!appointmentQueueMatches) {
      throw new ValidationError(
        'The appointment does not belong to the facility associated with this queue.'
      );
    }
  }

  if (
    targetEncounterId
  ) {
    const encounterExists =
      await repository.encounterMatchesOrganizationAndPatient(
        targetEncounterId,
        targetPatientId,
        organizationId
      );

    if (!encounterExists) {
      throw new NotFoundError(
        `Encounter '${targetEncounterId}' was not found for this patient in this organization.`
      );
    }

    const encounterQueueMatches =
      await repository.encounterMatchesQueue(
        targetEncounterId,
        targetQueueId,
        organizationId
      );

    if (!encounterQueueMatches) {
      throw new ValidationError(
        'The encounter does not belong to the facility associated with this queue.'
      );
    }
  }

  const row =
    await repository.updateQueueEntry(
      queueEntryId,
      organizationId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Queue entry '${queueEntryId}' was not found in this organization.`
    );
  }

  return mapQueueEntryRowToDomain(
    row
  );
}