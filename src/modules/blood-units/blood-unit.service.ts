import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createBloodUnitSchema,
  searchBloodUnitsSchema,
  updateBloodUnitSchema,
} from './blood-unit.validation';

import {
  createBloodUnit,
  donationBelongsToOrganization,
  donationMatchesFacility,
  facilityBelongsToOrganization,
  findBloodUnitById,
  findBloodUnitByUnitNumber,
  searchBloodUnits,
  storageLocationBelongsToFacility,
  updateBloodUnit,
} from './blood-unit.repository';

import {
  mapBloodUnitRowToDomain,
} from './blood-unit.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createBloodUnitService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createBloodUnitSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood unit data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  const facilityValid =
    await facilityBelongsToOrganization(
      data.facilityId,
      organizationId
    );

  if (!facilityValid) {
    throw new NotFoundError(
      'Facility was not found in this organization.'
    );
  }

  if (data.donationId) {
    const donationValid =
      await donationBelongsToOrganization(
        data.donationId,
        organizationId
      );

    if (!donationValid) {
      throw new NotFoundError(
        'Blood donation was not found in this organization.'
      );
    }

    const donationFacilityValid =
      await donationMatchesFacility(
        data.donationId,
        data.facilityId
      );

    if (!donationFacilityValid) {
      throw new ValidationError(
        'The selected blood donation does not belong to the selected facility.'
      );
    }
  }

  if (
    data.storageLocationId
  ) {
    const locationValid =
      await storageLocationBelongsToFacility(
        data.storageLocationId,
        data.facilityId
      );

    if (!locationValid) {
      throw new ValidationError(
        'The selected storage location does not belong to the selected facility.'
      );
    }
  }

  const duplicate =
    await findBloodUnitByUnitNumber(
      organizationId,
      data.facilityId,
      data.unitNumber
    );

  if (duplicate) {
    throw new ConflictError(
      `Blood unit number '${data.unitNumber}' already exists for this facility.`
    );
  }

  if (
    data.collectedAt &&
    data.expiresAt
  ) {
    if (
      new Date(
        data.expiresAt
      ).getTime() <=
      new Date(
        data.collectedAt
      ).getTime()
    ) {
      throw new ValidationError(
        'expiresAt must be later than collectedAt.'
      );
    }
  }

  try {
    const row =
      await createBloodUnit(
        organizationId,
        data
      );

    return mapBloodUnitRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Blood unit number '${data.unitNumber}' already exists for this facility.`
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced blood unit records does not exist.'
      );
    }

    throw error;
  }
}

/**
 * ============================================================
 * GET
 * ============================================================
 */

export async function getBloodUnitService(
  organizationId: string,
  bloodUnitId: string
) {
  const row =
    await findBloodUnitById(
      organizationId,
      bloodUnitId
    );

  if (!row) {
    throw new NotFoundError(
      `Blood unit '${bloodUnitId}' was not found.`
    );
  }

  return mapBloodUnitRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchBloodUnitsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchBloodUnitsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood unit search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchBloodUnits(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapBloodUnitRowToDomain
    ),
    total: result.total,
    limit: result.limit,
    offset: result.offset,
  };
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateBloodUnitService(
  organizationId: string,
  bloodUnitId: string,
  input: unknown
) {
  const parsed =
    updateBloodUnitSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood unit update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findBloodUnitById(
      organizationId,
      bloodUnitId
    );

  if (!existing) {
    throw new NotFoundError(
      `Blood unit '${bloodUnitId}' was not found.`
    );
  }

  const data = parsed.data;

  const facilityId =
    data.facilityId ??
    existing.facility_id;

  const donationId =
    data.donationId !==
    undefined
      ? data.donationId
      : existing.donation_id;

  const storageLocationId =
    data.storageLocationId !==
    undefined
      ? data.storageLocationId
      : existing.storage_location_id;

  const unitNumber =
    data.unitNumber ??
    existing.unit_number;

  const collectedAt =
    data.collectedAt !==
    undefined
      ? data.collectedAt
      : existing.collected_at;

  const expiresAt =
    data.expiresAt !==
    undefined
      ? data.expiresAt
      : existing.expires_at;

  const status =
    data.status ??
    existing.status;

  const quarantineReason =
    data.quarantineReason !==
    undefined
      ? data.quarantineReason
      : existing.quarantine_reason;

  const facilityValid =
    await facilityBelongsToOrganization(
      facilityId,
      organizationId
    );

  if (!facilityValid) {
    throw new NotFoundError(
      'Facility was not found in this organization.'
    );
  }

  if (donationId) {
    const donationValid =
      await donationBelongsToOrganization(
        donationId,
        organizationId
      );

    if (!donationValid) {
      throw new NotFoundError(
        'Blood donation was not found in this organization.'
      );
    }

    const donationFacilityValid =
      await donationMatchesFacility(
        donationId,
        facilityId
      );

    if (!donationFacilityValid) {
      throw new ValidationError(
        'The selected blood donation does not belong to the selected facility.'
      );
    }
  }

  if (storageLocationId) {
    const locationValid =
      await storageLocationBelongsToFacility(
        storageLocationId,
        facilityId
      );

    if (!locationValid) {
      throw new ValidationError(
        'The selected storage location does not belong to the selected facility.'
      );
    }
  }

  if (
    collectedAt &&
    expiresAt
  ) {
    const collected =
      new Date(
        collectedAt instanceof Date
          ? collectedAt
          : collectedAt
      ).getTime();

    const expires =
      new Date(
        expiresAt instanceof Date
          ? expiresAt
          : expiresAt
      ).getTime();

    if (
      expires <= collected
    ) {
      throw new ValidationError(
        'expiresAt must be later than collectedAt.'
      );
    }
  }

  if (
    quarantineReason &&
    status !== 'quarantined'
  ) {
    throw new ValidationError(
      'quarantineReason should only be provided when status is quarantined.'
    );
  }

  const duplicate =
    await findBloodUnitByUnitNumber(
      organizationId,
      facilityId,
      unitNumber
    );

  if (
    duplicate &&
    duplicate.id !== bloodUnitId
  ) {
    throw new ConflictError(
      `Blood unit number '${unitNumber}' already exists for this facility.`
    );
  }

  try {
    const row =
      await updateBloodUnit(
        organizationId,
        bloodUnitId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Blood unit '${bloodUnitId}' was not found.`
      );
    }

    return mapBloodUnitRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Blood unit number '${unitNumber}' already exists for this facility.`
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced blood unit records does not exist.'
      );
    }

    throw error;
  }
}

function isPostgreSQLError(
  error: unknown
): error is {
  code?: string;
} {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error
  );
}