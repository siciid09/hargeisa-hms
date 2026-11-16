import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createWardSchema,
  updateWardSchema,
  wardSearchSchema,
} from './ward.validation';

import {
  mapWardRowToWard,
} from './ward.mapper';

import * as repository
  from './ward.repository';

import type {
  CreateWardDTO,
  UpdateWardDTO,
  Ward,
  WardListResult,
} from './ward.types';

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

export async function createWardService(
  organizationId: string,
  payload: unknown
): Promise<Ward> {
  const validation =
    createWardSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid ward data.',
      validation.error.issues
    );
  }

  const data:
    CreateWardDTO =
      validation.data;

  const facilityExists =
    await repository.facilityBelongsToOrganization(
      data.facilityId,
      organizationId
    );

  if (!facilityExists) {
    throw new NotFoundError(
      `Facility '${data.facilityId}' was not found in this organization.`
    );
  }

  if (
    data.departmentId
  ) {
    const departmentExists =
      await repository.departmentBelongsToFacility(
        data.departmentId,
        data.facilityId
      );

    if (!departmentExists) {
      throw new ValidationError(
        'The selected department does not belong to the selected facility.'
      );
    }
  }

  if (
    data.locationId
  ) {
    const locationExists =
      await repository.locationBelongsToFacility(
        data.locationId,
        data.facilityId
      );

    if (!locationExists) {
      throw new ValidationError(
        'The selected location does not belong to the selected facility.'
      );
    }
  }

  try {
    const row =
      await repository.createWard(
        data
      );

    return mapWardRowToWard(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Ward code '${data.code}' already exists in this facility.`
      );
    }

    throw error;
  }
}

export async function getWardService(
  organizationId: string,
  wardId: string
): Promise<Ward> {
  const row =
    await repository.findWardById(
      organizationId,
      wardId
    );

  if (!row) {
    throw new NotFoundError(
      `Ward '${wardId}' was not found in this organization.`
    );
  }

  return mapWardRowToWard(
    row
  );
}

export async function searchWardsService(
  organizationId: string,
  queryParams: unknown
): Promise<WardListResult> {
  const validation =
    wardSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid ward search parameters.',
      validation.error.issues
    );
  }

  const {
    facilityId,
    departmentId,
    locationId,
    code,
    name,
    wardType,
    sexRestriction,
    active,
    q,
    page,
    limit,
  } = validation.data;

  if (
    facilityId
  ) {
    const facilityExists =
      await repository.facilityBelongsToOrganization(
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
    facilityId &&
    departmentId
  ) {
    const departmentExists =
      await repository.departmentBelongsToFacility(
        departmentId,
        facilityId
      );

    if (!departmentExists) {
      throw new ValidationError(
        'The selected department does not belong to the selected facility.'
      );
    }
  }

  if (
    facilityId &&
    locationId
  ) {
    const locationExists =
      await repository.locationBelongsToFacility(
        locationId,
        facilityId
      );

    if (!locationExists) {
      throw new ValidationError(
        'The selected location does not belong to the selected facility.'
      );
    }
  }

  const offset =
    (page - 1) *
    limit;

  const result =
    await repository.searchWards(
      organizationId,
      {
        facilityId,
        departmentId,
        locationId,
        code,
        name,
        wardType,
        sexRestriction,
        active,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapWardRowToWard
      ),

    meta: {
      total:
        result.total,
      page,
      limit,
      totalPages:
        result.total === 0
          ? 0
          : Math.ceil(
              result.total /
                limit
            ),
    },
  };
}

export async function updateWardService(
  organizationId: string,
  wardId: string,
  payload: unknown
): Promise<Ward> {
  const validation =
    updateWardSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid ward update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findWardById(
      organizationId,
      wardId
    );

  if (!existing) {
    throw new NotFoundError(
      `Ward '${wardId}' was not found in this organization.`
    );
  }

  const data:
    UpdateWardDTO =
      validation.data;

  const facilityId =
    data.facilityId ??
    existing.facility_id;

  const facilityExists =
    await repository.facilityBelongsToOrganization(
      facilityId,
      organizationId
    );

  if (!facilityExists) {
    throw new NotFoundError(
      `Facility '${facilityId}' was not found in this organization.`
    );
  }

  const departmentId =
    data.departmentId !== undefined
      ? data.departmentId
      : existing.department_id;

  const locationId =
    data.locationId !== undefined
      ? data.locationId
      : existing.location_id;

  if (
    departmentId
  ) {
    const departmentExists =
      await repository.departmentBelongsToFacility(
        departmentId,
        facilityId
      );

    if (!departmentExists) {
      throw new ValidationError(
        'The selected department does not belong to the selected facility.'
      );
    }
  }

  if (
    locationId
  ) {
    const locationExists =
      await repository.locationBelongsToFacility(
        locationId,
        facilityId
      );

    if (!locationExists) {
      throw new ValidationError(
        'The selected location does not belong to the selected facility.'
      );
    }
  }

  try {
    const row =
      await repository.updateWard(
        organizationId,
        wardId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Ward '${wardId}' was not found in this organization.`
      );
    }

    return mapWardRowToWard(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'Another ward already uses this code in the selected facility.'
      );
    }

    throw error;
  }
}

export async function deleteWardService(
  organizationId: string,
  wardId: string
): Promise<Ward> {
  const existing =
    await repository.findWardById(
      organizationId,
      wardId
    );

  if (!existing) {
    throw new NotFoundError(
      `Ward '${wardId}' was not found in this organization.`
    );
  }

  const row =
    await repository.deleteWard(
      organizationId,
      wardId
    );

  if (!row) {
    throw new NotFoundError(
      `Ward '${wardId}' was not found in this organization.`
    );
  }

  return mapWardRowToWard(
    row
  );
}