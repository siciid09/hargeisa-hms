import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createLocationSchema,
  locationSearchSchema,
  updateLocationSchema,
} from './location.validation';

import {
  mapLocationRowToDomain,
} from './location.mapper';

import * as repository from './location.repository';

import type {
  Location,
  LocationListResult,
  CreateLocationDTO,
  UpdateLocationDTO,
} from './location.types';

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

export async function createLocationService(
  organizationId: string,
  payload: unknown
): Promise<Location> {
  if (!organizationId) {
    throw new ValidationError(
      'Organization context is required.'
    );
  }

  const validation =
    createLocationSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid location data',
      validation.error.issues
    );
  }

  const data: CreateLocationDTO =
    validation.data;

  const facilityExists =
    await repository.findFacilityForOrganization(
      data.facilityId,
      organizationId
    );

  if (!facilityExists) {
    throw new NotFoundError(
      `Facility '${data.facilityId}' was not found in this organization.`
    );
  }

  if (data.departmentId) {
    const departmentExists =
      await repository.findDepartmentInFacility(
        data.departmentId,
        data.facilityId
      );

    if (!departmentExists) {
      throw new NotFoundError(
        `Department '${data.departmentId}' was not found in this facility.`
      );
    }
  }

  if (data.parentLocationId) {
    const parentExists =
      await repository.findParentLocationInFacility(
        data.parentLocationId,
        data.facilityId
      );

    if (!parentExists) {
      throw new NotFoundError(
        `Parent location '${data.parentLocationId}' was not found in this facility.`
      );
    }
  }

  try {
    const row =
      await repository.createLocation(
        data
      );

    return mapLocationRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'The specified facility, department, or parent location does not exist.'
      );
    }

    throw error;
  }
}

export async function getLocationService(
  organizationId: string,
  locationId: string
): Promise<Location> {
  if (!organizationId) {
    throw new ValidationError(
      'Organization context is required.'
    );
  }

  if (!locationId) {
    throw new ValidationError(
      'Location ID is required.'
    );
  }

  const row =
    await repository.findLocationById(
      locationId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Location '${locationId}' was not found in this organization.`
    );
  }

  return mapLocationRowToDomain(
    row
  );
}

export async function searchLocationsService(
  organizationId: string,
  queryParams: unknown
): Promise<LocationListResult> {
  if (!organizationId) {
    throw new ValidationError(
      'Organization context is required.'
    );
  }

  const validation =
    locationSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid location search parameters',
      validation.error.issues
    );
  }

  const {
    facilityId,
    departmentId,
    parentLocationId,
    locationType,
    floor,
    active,
    q,
    page,
    limit,
  } = validation.data;

  if (facilityId) {
    const facilityExists =
      await repository.findFacilityForOrganization(
        facilityId,
        organizationId
      );

    if (!facilityExists) {
      throw new NotFoundError(
        `Facility '${facilityId}' was not found in this organization.`
      );
    }
  }

  if (
    departmentId &&
    facilityId
  ) {
    const departmentExists =
      await repository.findDepartmentInFacility(
        departmentId,
        facilityId
      );

    if (!departmentExists) {
      throw new NotFoundError(
        `Department '${departmentId}' was not found in this facility.`
      );
    }
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchLocations(
      organizationId,
      facilityId,
      departmentId,
      parentLocationId,
      locationType,
      floor,
      active,
      q,
      limit,
      offset
    );

  return {
    data: result.rows.map(
      mapLocationRowToDomain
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

export async function updateLocationService(
  organizationId: string,
  locationId: string,
  payload: unknown
): Promise<Location> {
  if (!organizationId) {
    throw new ValidationError(
      'Organization context is required.'
    );
  }

  if (!locationId) {
    throw new ValidationError(
      'Location ID is required.'
    );
  }

  const validation =
    updateLocationSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid location update data',
      validation.error.issues
    );
  }

  const existing =
    await repository.findLocationById(
      locationId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Location '${locationId}' was not found in this organization.`
    );
  }

  const data: UpdateLocationDTO =
    validation.data;

  /**
   * If department is being changed,
   * it must belong to the same facility.
   */
  if (
    data.departmentId
  ) {
    const departmentExists =
      await repository.findDepartmentInFacility(
        data.departmentId,
        existing.facility_id
      );

    if (!departmentExists) {
      throw new NotFoundError(
        `Department '${data.departmentId}' was not found in this facility.`
      );
    }
  }

  /**
   * If parent location is being changed,
   * it must belong to the same facility.
   */
  if (
    data.parentLocationId
  ) {
    if (
      data.parentLocationId ===
      locationId
    ) {
      throw new ValidationError(
        'A location cannot be its own parent.'
      );
    }

    const parentExists =
      await repository.findParentLocationInFacility(
        data.parentLocationId,
        existing.facility_id
      );

    if (!parentExists) {
      throw new NotFoundError(
        `Parent location '${data.parentLocationId}' was not found in this facility.`
      );
    }
  }

  try {
    const row =
      await repository.updateLocation(
        locationId,
        organizationId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Location '${locationId}' was not found in this organization.`
      );
    }

    return mapLocationRowToDomain(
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
      error.code === '23503'
    ) {
      throw new ValidationError(
        'The specified department or parent location does not exist.'
      );
    }

    throw error;
  }
}