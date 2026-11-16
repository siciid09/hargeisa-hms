import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createGasTypeSchema,
  searchGasTypesSchema,
  updateGasTypeSchema,
} from './gas-type.validation';

import {
  createGasType,
  findGasTypeByCode,
  findGasTypeById,
  searchGasTypes,
  updateGasType,
} from './gas-type.repository';

import {
  mapGasTypeRowToDomain,
} from './gas-type.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createGasTypeService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createGasTypeSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid gas type data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  const existing =
    await findGasTypeByCode(
      organizationId,
      data.code
    );

  if (existing) {
    throw new ConflictError(
      `Gas type code '${data.code}' already exists in this organization.`
    );
  }

  try {
    const row =
      await createGasType(
        organizationId,
        data
      );

    return mapGasTypeRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Gas type code '${data.code}' already exists in this organization.`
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

export async function getGasTypeService(
  organizationId: string,
  gasTypeId: string
) {
  const row =
    await findGasTypeById(
      organizationId,
      gasTypeId
    );

  if (!row) {
    throw new NotFoundError(
      `Gas type '${gasTypeId}' was not found.`
    );
  }

  return mapGasTypeRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchGasTypesService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchGasTypesSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid gas type search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchGasTypes(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapGasTypeRowToDomain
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

export async function updateGasTypeService(
  organizationId: string,
  gasTypeId: string,
  input: unknown
) {
  const parsed =
    updateGasTypeSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid gas type update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findGasTypeById(
      organizationId,
      gasTypeId
    );

  if (!existing) {
    throw new NotFoundError(
      `Gas type '${gasTypeId}' was not found.`
    );
  }

  const data = parsed.data;

  if (data.code) {
    const duplicate =
      await findGasTypeByCode(
        organizationId,
        data.code
      );

    if (
      duplicate &&
      duplicate.id !== gasTypeId
    ) {
      throw new ConflictError(
        `Gas type code '${data.code}' already exists in this organization.`
      );
    }
  }

  try {
    const row =
      await updateGasType(
        organizationId,
        gasTypeId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Gas type '${gasTypeId}' was not found.`
      );
    }

    return mapGasTypeRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'A gas type with this code already exists in this organization.'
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