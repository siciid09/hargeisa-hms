import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createGasCylinderSchema,
  searchGasCylindersSchema,
  updateGasCylinderSchema,
} from './gas-cylinder.validation';

import {
  createGasCylinder,
  facilityBelongsToOrganization,
  findGasCylinderById,
  findGasCylinderByNumber,
  gasTypeBelongsToOrganization,
  locationBelongsToFacility,
  searchGasCylinders,
  updateGasCylinder,
} from './gas-cylinder.repository';

import {
  mapGasCylinderRowToDomain,
} from './gas-cylinder.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createGasCylinderService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createGasCylinderSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid gas cylinder data.',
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

  const gasTypeValid =
    await gasTypeBelongsToOrganization(
      data.gasTypeId,
      organizationId
    );

  if (!gasTypeValid) {
    throw new NotFoundError(
      'Gas type was not found or is inactive in this organization.'
    );
  }

  if (
    data.currentLocationId
  ) {
    const locationValid =
      await locationBelongsToFacility(
        data.currentLocationId,
        data.facilityId
      );

    if (!locationValid) {
      throw new ValidationError(
        'The selected location does not belong to the selected facility.'
      );
    }
  }

  const duplicate =
    await findGasCylinderByNumber(
      organizationId,
      data.facilityId,
      data.cylinderNumber
    );

  if (duplicate) {
    throw new ConflictError(
      `Cylinder number '${data.cylinderNumber}' already exists for this facility.`
    );
  }

  try {
    const row =
      await createGasCylinder(
        organizationId,
        data
      );

    return mapGasCylinderRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Cylinder number '${data.cylinderNumber}' already exists for this facility.`
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced gas cylinder records does not exist.'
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

export async function getGasCylinderService(
  organizationId: string,
  gasCylinderId: string
) {
  const row =
    await findGasCylinderById(
      organizationId,
      gasCylinderId
    );

  if (!row) {
    throw new NotFoundError(
      `Gas cylinder '${gasCylinderId}' was not found.`
    );
  }

  return mapGasCylinderRowToDomain(
    row
  );
}

/**
 * ============================================================
 * LIST / SEARCH
 * ============================================================
 */

export async function searchGasCylindersService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchGasCylindersSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid gas cylinder search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchGasCylinders(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapGasCylinderRowToDomain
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

export async function updateGasCylinderService(
  organizationId: string,
  gasCylinderId: string,
  input: unknown
) {
  const parsed =
    updateGasCylinderSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid gas cylinder update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findGasCylinderById(
      organizationId,
      gasCylinderId
    );

  if (!existing) {
    throw new NotFoundError(
      `Gas cylinder '${gasCylinderId}' was not found.`
    );
  }

  const data = parsed.data;

  const facilityId =
    data.facilityId ??
    existing.facility_id;

  const gasTypeId =
    data.gasTypeId ??
    existing.gas_type_id;

  const cylinderNumber =
    data.cylinderNumber ??
    existing.cylinder_number;

  const locationId =
    data.currentLocationId !==
    undefined
      ? data.currentLocationId
      : existing.current_location_id;

  const gasTypeValid =
    await gasTypeBelongsToOrganization(
      gasTypeId,
      organizationId
    );

  if (!gasTypeValid) {
    throw new NotFoundError(
      'Gas type was not found or is inactive in this organization.'
    );
  }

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

  if (locationId) {
    const locationValid =
      await locationBelongsToFacility(
        locationId,
        facilityId
      );

    if (!locationValid) {
      throw new ValidationError(
        'The selected location does not belong to the selected facility.'
      );
    }
  }

  const duplicate =
    await findGasCylinderByNumber(
      organizationId,
      facilityId,
      cylinderNumber
    );

  if (
    duplicate &&
    duplicate.id !== gasCylinderId
  ) {
    throw new ConflictError(
      `Cylinder number '${cylinderNumber}' already exists for this facility.`
    );
  }

  try {
    const row =
      await updateGasCylinder(
        organizationId,
        gasCylinderId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Gas cylinder '${gasCylinderId}' was not found.`
      );
    }

    return mapGasCylinderRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Cylinder number '${cylinderNumber}' already exists for this facility.`
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced gas cylinder records does not exist.'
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