import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createBloodDonorSchema,
  searchBloodDonorsSchema,
  updateBloodDonorSchema,
} from './blood-donor.validation';

import {
  createBloodDonor,
  findBloodDonorByDonorNumber,
  findBloodDonorById,
  searchBloodDonors,
  updateBloodDonor,
} from './blood-donor.repository';

import {
  mapBloodDonorRowToDomain,
} from './blood-donor.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createBloodDonorService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createBloodDonorSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood donor data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  const existing =
    await findBloodDonorByDonorNumber(
      organizationId,
      data.donorNumber
    );

  if (existing) {
    throw new ConflictError(
      `Donor number '${data.donorNumber}' already exists in this organization.`
    );
  }

  try {
    const row =
      await createBloodDonor(
        organizationId,
        data
      );

    return mapBloodDonorRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Donor number '${data.donorNumber}' already exists in this organization.`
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

export async function getBloodDonorService(
  organizationId: string,
  bloodDonorId: string
) {
  const row =
    await findBloodDonorById(
      organizationId,
      bloodDonorId
    );

  if (!row) {
    throw new NotFoundError(
      `Blood donor '${bloodDonorId}' was not found.`
    );
  }

  return mapBloodDonorRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchBloodDonorsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchBloodDonorsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood donor search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchBloodDonors(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapBloodDonorRowToDomain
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

export async function updateBloodDonorService(
  organizationId: string,
  bloodDonorId: string,
  input: unknown
) {
  const parsed =
    updateBloodDonorSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood donor update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findBloodDonorById(
      organizationId,
      bloodDonorId
    );

  if (!existing) {
    throw new NotFoundError(
      `Blood donor '${bloodDonorId}' was not found.`
    );
  }

  const data = parsed.data;

  if (data.donorNumber) {
    const duplicate =
      await findBloodDonorByDonorNumber(
        organizationId,
        data.donorNumber
      );

    if (
      duplicate &&
      duplicate.id !== bloodDonorId
    ) {
      throw new ConflictError(
        `Donor number '${data.donorNumber}' already exists in this organization.`
      );
    }
  }

  try {
    const row =
      await updateBloodDonor(
        organizationId,
        bloodDonorId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Blood donor '${bloodDonorId}' was not found.`
      );
    }

    return mapBloodDonorRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'A donor with this donor number already exists in this organization.'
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