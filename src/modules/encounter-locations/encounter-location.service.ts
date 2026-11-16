import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createEncounterLocationSchema,
  updateEncounterLocationSchema,
  encounterLocationSearchSchema,
} from './encounter-location.validation';

import {
  mapEncounterLocationRowToDomain,
} from './encounter-location.mapper';

import * as repository
  from './encounter-location.repository';

import type {
  EncounterLocation,
  EncounterLocationListResult,
  CreateEncounterLocationDTO,
  UpdateEncounterLocationDTO,
} from './encounter-location.types';

export async function createEncounterLocationService(
  organizationId: string,
  encounterId: string,
  payload: unknown
): Promise<EncounterLocation> {
  const validation =
    createEncounterLocationSchema.safeParse(
      {
        ...(payload as Record<string, unknown>),
        encounterId,
      }
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid encounter location data.',
      validation.error.issues
    );
  }

  const data: CreateEncounterLocationDTO =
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

  const locationExists =
    await repository.locationBelongsToOrganization(
      data.locationId,
      organizationId
    );

  if (!locationExists) {
    throw new NotFoundError(
      `Location '${data.locationId}' was not found in this organization.`
    );
  }

  const locationMatchesFacility =
    await repository.locationBelongsToEncounterFacility(
      data.locationId,
      encounterId,
      organizationId
    );

  if (!locationMatchesFacility) {
    throw new ValidationError(
      'The location does not belong to the encounter facility.'
    );
  }

  const row =
    await repository.createEncounterLocation(
      data
    );

  return mapEncounterLocationRowToDomain(
    row
  );
}

export async function getEncounterLocationService(
  organizationId: string,
  encounterLocationId: string
): Promise<EncounterLocation> {
  if (!encounterLocationId) {
    throw new ValidationError(
      'Encounter location ID is required.'
    );
  }

  const row =
    await repository.findEncounterLocationById(
      encounterLocationId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Encounter location '${encounterLocationId}' was not found in this organization.`
    );
  }

  return mapEncounterLocationRowToDomain(
    row
  );
}

export async function searchEncounterLocationsService(
  organizationId: string,
  queryParams: unknown,
  routeEncounterId?: string
): Promise<EncounterLocationListResult> {
  const validation =
    encounterLocationSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid encounter location search parameters.',
      validation.error.issues
    );
  }

  const {
    encounterId,
    locationId,
    status,
    startsFrom,
    startsTo,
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
    locationId
  ) {
    const locationExists =
      await repository.locationBelongsToOrganization(
        locationId,
        organizationId
      );

    if (!locationExists) {
      throw new NotFoundError(
        `Location '${locationId}' was not found in this organization.`
      );
    }

    if (
      targetEncounterId
    ) {
      const locationMatchesFacility =
        await repository.locationBelongsToEncounterFacility(
          locationId,
          targetEncounterId,
          organizationId
        );

      if (!locationMatchesFacility) {
        throw new ValidationError(
          'The location does not belong to the encounter facility.'
        );
      }
    }
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchEncounterLocations(
      organizationId,
      {
        encounterId:
          targetEncounterId,
        locationId,
        status,
        startsFrom,
        startsTo,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapEncounterLocationRowToDomain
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

export async function updateEncounterLocationService(
  organizationId: string,
  encounterLocationId: string,
  payload: unknown
): Promise<EncounterLocation> {
  if (!encounterLocationId) {
    throw new ValidationError(
      'Encounter location ID is required.'
    );
  }

  const validation =
    updateEncounterLocationSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid encounter location update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findEncounterLocationById(
      encounterLocationId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Encounter location '${encounterLocationId}' was not found in this organization.`
    );
  }

  const data: UpdateEncounterLocationDTO =
    validation.data;

  const targetLocationId =
    data.locationId ??
    existing.location_id;

  const locationExists =
    await repository.locationBelongsToOrganization(
      targetLocationId,
      organizationId
    );

  if (!locationExists) {
    throw new NotFoundError(
      `Location '${targetLocationId}' was not found in this organization.`
    );
  }

  const locationMatchesFacility =
    await repository.locationBelongsToEncounterFacility(
      targetLocationId,
      existing.encounter_id,
      organizationId
    );

  if (!locationMatchesFacility) {
    throw new ValidationError(
      'The location does not belong to the encounter facility.'
    );
  }

  const row =
    await repository.updateEncounterLocation(
      encounterLocationId,
      organizationId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Encounter location '${encounterLocationId}' was not found in this organization.`
    );
  }

  return mapEncounterLocationRowToDomain(
    row
  );
}

export async function deleteEncounterLocationService(organizationId: string, encounterLocationId: string): Promise<EncounterLocation> {
  if (!encounterLocationId) throw new ValidationError('Encounter location ID is required.');
  const existing = await repository.findEncounterLocationById(encounterLocationId, organizationId);
  if (!existing) throw new NotFoundError('Encounter location was not found in this organization.');
  const deleted = await repository.deleteEncounterLocation(encounterLocationId, organizationId);
  if (!deleted) throw new NotFoundError('Encounter location was not found in this organization.');
  return mapEncounterLocationRowToDomain(existing);
}
