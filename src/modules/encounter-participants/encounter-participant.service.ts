import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createEncounterParticipantSchema,
  updateEncounterParticipantSchema,
  encounterParticipantSearchSchema,
} from './encounter-participant.validation';

import {
  mapEncounterParticipantRowToDomain,
} from './encounter-participant.mapper';

import * as repository
  from './encounter-participant.repository';

import type {
  EncounterParticipant,
  EncounterParticipantListResult,
  CreateEncounterParticipantDTO,
  UpdateEncounterParticipantDTO,
} from './encounter-participant.types';

export async function createEncounterParticipantService(
  organizationId: string,
  encounterId: string,
  payload: unknown
): Promise<EncounterParticipant> {
  const validation =
    createEncounterParticipantSchema.safeParse(
      {
        ...(payload as Record<string, unknown>),
        encounterId,
      }
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid encounter participant data.',
      validation.error.issues
    );
  }

  const data: CreateEncounterParticipantDTO =
    validation.data;

  if (
    data.encounterId !== encounterId
  ) {
    throw new ValidationError(
      'Encounter ID in the request does not match the route encounter ID.'
    );
  }

  const encounterExists =
    await repository.encounterBelongsToOrganization(
      encounterId,
      organizationId
    );

  if (!encounterExists) {
    throw new NotFoundError(
      `Encounter '${encounterId}' was not found in this organization.`
    );
  }

  const staffExists =
    await repository.staffBelongsToOrganization(
      data.staffId,
      organizationId
    );

  if (!staffExists) {
    throw new NotFoundError(
      `Staff '${data.staffId}' was not found in this organization.`
    );
  }

  const row =
    await repository.createEncounterParticipant(
      data
    );

  return mapEncounterParticipantRowToDomain(
    row
  );
}

export async function getEncounterParticipantService(
  organizationId: string,
  participantId: string
): Promise<EncounterParticipant> {
  if (!participantId) {
    throw new ValidationError(
      'Participant ID is required.'
    );
  }

  const row =
    await repository.findEncounterParticipantById(
      participantId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Encounter participant '${participantId}' was not found in this organization.`
    );
  }

  return mapEncounterParticipantRowToDomain(
    row
  );
}

export async function searchEncounterParticipantsService(
  organizationId: string,
  queryParams: unknown,
  routeEncounterId?: string
): Promise<EncounterParticipantListResult> {
  const validation =
    encounterParticipantSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid encounter participant search parameters.',
      validation.error.issues
    );
  }

  const {
    encounterId,
    staffId,
    participantRole,
    isPrimary,
    page,
    limit,
  } = validation.data;

  const targetEncounterId =
    routeEncounterId ??
    encounterId;

  if (
    routeEncounterId &&
    encounterId &&
    routeEncounterId !== encounterId
  ) {
    throw new ValidationError(
      'Encounter ID in the query does not match the route encounter ID.'
    );
  }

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

  if (
    staffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        staffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Staff '${staffId}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchEncounterParticipants(
      organizationId,
      {
        encounterId:
          targetEncounterId,
        staffId,
        participantRole,
        isPrimary,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapEncounterParticipantRowToDomain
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

export async function updateEncounterParticipantService(
  organizationId: string,
  participantId: string,
  payload: unknown
): Promise<EncounterParticipant> {
  if (!participantId) {
    throw new ValidationError(
      'Participant ID is required.'
    );
  }

  const validation =
    updateEncounterParticipantSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid encounter participant update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findEncounterParticipantById(
      participantId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Encounter participant '${participantId}' was not found in this organization.`
    );
  }

  const data: UpdateEncounterParticipantDTO =
    validation.data;

  const targetStaffId =
    data.staffId ??
    existing.staff_id;

  const staffExists =
    await repository.staffBelongsToOrganization(
      targetStaffId,
      organizationId
    );

  if (!staffExists) {
    throw new NotFoundError(
      `Staff '${targetStaffId}' was not found in this organization.`
    );
  }

  const row =
    await repository.updateEncounterParticipant(
      participantId,
      organizationId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Encounter participant '${participantId}' was not found in this organization.`
    );
  }

  return mapEncounterParticipantRowToDomain(
    row
  );
}

export async function deleteEncounterParticipantService(organizationId: string, participantId: string): Promise<EncounterParticipant> {
  if (!participantId) throw new ValidationError('Encounter participant ID is required.');
  const existing = await repository.findEncounterParticipantById(participantId, organizationId);
  if (!existing) throw new NotFoundError('Encounter participant was not found in this organization.');
  const deleted = await repository.deleteEncounterParticipant(participantId, organizationId);
  if (!deleted) throw new NotFoundError('Encounter participant was not found in this organization.');
  return mapEncounterParticipantRowToDomain(existing);
}
