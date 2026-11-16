import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createOperatingTheatreSchema,
  searchOperatingTheatresSchema,
  updateOperatingTheatreSchema,
} from './operating-theatre.validation';

import {
  createOperatingTheatre,
  departmentBelongsToFacility,
  facilityBelongsToOrganization,
  findOperatingTheatreByCode,
  findOperatingTheatreById,
  parentLocationBelongsToFacility,
  searchOperatingTheatres,
  updateOperatingTheatre,
} from './operating-theatre.repository';

import {
  mapOperatingTheatreRowToDomain,
} from './operating-theatre.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createOperatingTheatreService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createOperatingTheatreSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid operating theatre data.',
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

  if (
    data.departmentId
  ) {
    const valid =
      await departmentBelongsToFacility(
        data.departmentId,
        data.facilityId
      );

    if (!valid) {
      throw new ValidationError(
        'The selected department does not belong to the selected facility.'
      );
    }
  }

  if (
    data.parentLocationId
  ) {
    const valid =
      await parentLocationBelongsToFacility(
        data.parentLocationId,
        data.facilityId
      );

    if (!valid) {
      throw new ValidationError(
        'The selected parent location does not belong to the selected facility.'
      );
    }

    if (
      data.parentLocationId ===
      undefined
    ) {
      throw new ValidationError(
        'Invalid parent location.'
      );
    }
  }

  if (data.code) {
    const duplicate =
      await findOperatingTheatreByCode(
        organizationId,
        data.facilityId,
        data.code
      );

    if (duplicate) {
      throw new ConflictError(
        `Theatre code '${data.code}' already exists in this facility.`
      );
    }
  }

  try {
    const row =
      await createOperatingTheatre(
        organizationId,
        data
      );

    return mapOperatingTheatreRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced operating theatre records does not exist.'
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

export async function getOperatingTheatreService(
  organizationId: string,
  operatingTheatreId: string
) {
  const row =
    await findOperatingTheatreById(
      organizationId,
      operatingTheatreId
    );

  if (!row) {
    throw new NotFoundError(
      `Operating theatre '${operatingTheatreId}' was not found.`
    );
  }

  return mapOperatingTheatreRowToDomain(
    row
  );
}

/**
 * ============================================================
 * LIST
 * ============================================================
 */

export async function searchOperatingTheatresService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchOperatingTheatresSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid operating theatre search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchOperatingTheatres(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapOperatingTheatreRowToDomain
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

export async function updateOperatingTheatreService(
  organizationId: string,
  operatingTheatreId: string,
  input: unknown
) {
  const parsed =
    updateOperatingTheatreSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid operating theatre update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findOperatingTheatreById(
      organizationId,
      operatingTheatreId
    );

  if (!existing) {
    throw new NotFoundError(
      `Operating theatre '${operatingTheatreId}' was not found.`
    );
  }

  const data = parsed.data;

  const facilityId =
    data.facilityId ??
    existing.facility_id;

  const departmentId =
    data.departmentId !==
    undefined
      ? data.departmentId
      : existing.department_id;

  const parentLocationId =
    data.parentLocationId !==
    undefined
      ? data.parentLocationId
      : existing.parent_location_id;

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

  if (departmentId) {
    const valid =
      await departmentBelongsToFacility(
        departmentId,
        facilityId
      );

    if (!valid) {
      throw new ValidationError(
        'The selected department does not belong to the selected facility.'
      );
    }
  }

  if (parentLocationId) {
    if (
      parentLocationId ===
      operatingTheatreId
    ) {
      throw new ValidationError(
        'An operating theatre cannot be its own parent location.'
      );
    }

    const valid =
      await parentLocationBelongsToFacility(
        parentLocationId,
        facilityId
      );

    if (!valid) {
      throw new ValidationError(
        'The selected parent location does not belong to the selected facility.'
      );
    }
  }

  const code =
    data.code !==
    undefined
      ? data.code
      : existing.code;

  if (code) {
    const duplicate =
      await findOperatingTheatreByCode(
        organizationId,
        facilityId,
        code
      );

    if (
      duplicate &&
      duplicate.id !==
        operatingTheatreId
    ) {
      throw new ConflictError(
        `Theatre code '${code}' already exists in this facility.`
      );
    }
  }

  try {
    const row =
      await updateOperatingTheatre(
        organizationId,
        operatingTheatreId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Operating theatre '${operatingTheatreId}' was not found.`
      );
    }

    return mapOperatingTheatreRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced operating theatre records does not exist.'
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