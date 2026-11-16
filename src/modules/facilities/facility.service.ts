import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createFacilitySchema,
  facilitySearchSchema,
  updateFacilitySchema,
} from './facility.validation';

import {
  mapFacilityRowToDomain,
} from './facility.mapper';

import * as repository from './facility.repository';

import type {
  Facility,
  FacilityListResult,
  CreateFacilityDTO,
  UpdateFacilityDTO,
} from './facility.types';

interface PostgreSQLError {
  code?: string;
  constraint?: string;
}

function isPostgreSQLError(
  error: unknown
): error is PostgreSQLError {
  return (
    typeof error === 'object' &&
    error !== null &&
    (
      'code' in error ||
      'constraint' in error
    )
  );
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createFacilityService(
  organizationId: string,
  authUserId: string,
  payload: unknown
): Promise<Facility> {
  if (!organizationId) {
    throw new ValidationError(
      'Organization context is required.'
    );
  }

  const validation =
    createFacilitySchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid facility data',
      validation.error.issues
    );
  }

  const data: CreateFacilityDTO =
    validation.data;

  try {
    const row =
      await repository.createFacility(
        organizationId,
        authUserId,
        data
      );

    return mapFacilityRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Facility code '${data.code}' already exists in this organization.`
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'The specified organization does not exist.'
      );
    }

    throw error;
  }
}

/**
 * ============================================================
 * GET ONE
 * ============================================================
 */

export async function getFacilityService(
  organizationId: string,
  facilityId: string
): Promise<Facility> {
  if (!organizationId) {
    throw new ValidationError(
      'Organization context is required.'
    );
  }

  if (!facilityId) {
    throw new ValidationError(
      'Facility ID is required.'
    );
  }

  const row =
    await repository.findFacilityById(
      facilityId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Facility '${facilityId}' was not found in this organization.`
    );
  }

  return mapFacilityRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchFacilitiesService(
  organizationId: string,
  queryParams: unknown
): Promise<FacilityListResult> {
  if (!organizationId) {
    throw new ValidationError(
      'Organization context is required.'
    );
  }

  const validation =
    facilitySearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid facility search parameters',
      validation.error.issues
    );
  }

  const {
    q,
    facilityType,
    active,
    page,
    limit,
  } = validation.data;

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchFacilities(
      organizationId,
      q,
      facilityType,
      active,
      limit,
      offset
    );

  return {
    data: result.rows.map(
      mapFacilityRowToDomain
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

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateFacilityService(
  organizationId: string,
  authUserId: string,
  facilityId: string,
  payload: unknown
): Promise<Facility> {
  if (!organizationId) {
    throw new ValidationError(
      'Organization context is required.'
    );
  }

  if (!facilityId) {
    throw new ValidationError(
      'Facility ID is required.'
    );
  }

  const validation =
    updateFacilitySchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid facility update data',
      validation.error.issues
    );
  }

  const existing =
    await repository.findFacilityById(
      facilityId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Facility '${facilityId}' was not found in this organization.`
    );
  }

  const data: UpdateFacilityDTO =
    validation.data;

  try {
    const row =
      await repository.updateFacility(
        facilityId,
        organizationId,
        authUserId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Facility '${facilityId}' was not found in this organization.`
      );
    }

    return mapFacilityRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      error instanceof NotFoundError ||
      error instanceof ConflictError ||
      error instanceof ValidationError
    ) {
      throw error;
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Facility code '${data.code}' already exists in this organization.`
      );
    }

    throw error;
  }
}
