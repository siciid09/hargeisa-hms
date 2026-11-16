import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createBedSchema,
  updateBedSchema,
  bedSearchSchema,
} from './bed.validation';

import {
  mapBedRowToBed,
} from './bed.mapper';

import * as repository
  from './bed.repository';

import type {
  CreateBedDTO,
  UpdateBedDTO,
  Bed,
  BedListResult,
} from './bed.types';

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

export async function createBedService(
  organizationId: string,
  payload: unknown
): Promise<Bed> {
  const validation =
    createBedSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid bed data.',
      validation.error.issues
    );
  }

  const data:
    CreateBedDTO =
      validation.data;

  const wardExists =
    await repository.wardBelongsToOrganization(
      data.wardId,
      organizationId
    );

  if (!wardExists) {
    throw new NotFoundError(
      `Ward '${data.wardId}' was not found in this organization.`
    );
  }

  if (
    data.roomId
  ) {
    const roomExists =
      await repository.roomBelongsToWard(
        data.roomId,
        data.wardId,
        organizationId
      );

    if (!roomExists) {
      throw new ValidationError(
        'The selected room does not belong to the selected ward.'
      );
    }
  }

  if (
    data.locationId
  ) {
    const locationExists =
      await repository.locationBelongsToWardFacility(
        data.locationId,
        data.wardId,
        organizationId
      );

    if (!locationExists) {
      throw new ValidationError(
        'The selected location does not belong to the ward facility.'
      );
    }
  }

  try {
    const row =
      await repository.createBed(
        data
      );

    return mapBedRowToBed(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Bed number '${data.bedNumber}' already exists in this ward.`
      );
    }

    throw error;
  }
}

export async function getBedService(
  organizationId: string,
  bedId: string
): Promise<Bed> {
  const row =
    await repository.findBedById(
      organizationId,
      bedId
    );

  if (!row) {
    throw new NotFoundError(
      `Bed '${bedId}' was not found in this organization.`
    );
  }

  return mapBedRowToBed(
    row
  );
}

export async function searchBedsService(
  organizationId: string,
  queryParams: unknown,
  routeRoomId?: string
): Promise<BedListResult> {
  const validation =
    bedSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid bed search parameters.',
      validation.error.issues
    );
  }

  const {
    facilityId,
    wardId,
    roomId,
    locationId,
    bedNumber,
    bedType,
    operationalStatus,
    active,
    availableOnly,
    q,
    page,
    limit,
  } = validation.data;

  if (
    routeRoomId &&
    roomId &&
    routeRoomId !== roomId
  ) {
    throw new ValidationError(
      'Room ID in the query does not match the route room ID.'
    );
  }

  const targetRoomId =
    routeRoomId ??
    roomId;

  if (
    targetRoomId
  ) {
    const roomExists =
      await repository.roomBelongsToOrganization(
        targetRoomId,
        organizationId
      );

    if (!roomExists) {
      throw new NotFoundError(
        `Room '${targetRoomId}' was not found in this organization.`
      );
    }
  }

  if (
    targetRoomId &&
    wardId
  ) {
    const roomMatchesWard =
      await repository.roomBelongsToWard(
        targetRoomId,
        wardId,
        organizationId
      );

    if (!roomMatchesWard) {
      throw new ValidationError(
        'The selected room does not belong to the selected ward.'
      );
    }
  }

  if (
    wardId
  ) {
    const wardExists =
      await repository.wardBelongsToOrganization(
        wardId,
        organizationId
      );

    if (!wardExists) {
      throw new NotFoundError(
        `Ward '${wardId}' was not found in this organization.`
      );
    }
  }

  if (
    wardId &&
    locationId
  ) {
    const locationExists =
      await repository.locationBelongsToWardFacility(
        locationId,
        wardId,
        organizationId
      );

    if (!locationExists) {
      throw new ValidationError(
        'The selected location does not belong to the ward facility.'
      );
    }
  }

  const offset =
    (page - 1) *
    limit;

  const result =
    await repository.searchBeds(
      organizationId,
      {
        facilityId,
        wardId,
        roomId:
          targetRoomId,
        locationId,
        bedNumber,
        bedType,
        operationalStatus,
        active,
        availableOnly,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapBedRowToBed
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

export async function updateBedService(
  organizationId: string,
  bedId: string,
  payload: unknown
): Promise<Bed> {
  const validation =
    updateBedSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid bed update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findBedById(
      organizationId,
      bedId
    );

  if (!existing) {
    throw new NotFoundError(
      `Bed '${bedId}' was not found in this organization.`
    );
  }

  const data:
    UpdateBedDTO =
      validation.data;

  const wardId =
    data.wardId ??
    existing.ward_id;

  const wardExists =
    await repository.wardBelongsToOrganization(
      wardId,
      organizationId
    );

  if (!wardExists) {
    throw new NotFoundError(
      `Ward '${wardId}' was not found in this organization.`
    );
  }

  const roomId =
    data.roomId !== undefined
      ? data.roomId
      : existing.room_id;

  const locationId =
    data.locationId !== undefined
      ? data.locationId
      : existing.location_id;

  if (
    roomId
  ) {
    const roomExists =
      await repository.roomBelongsToWard(
        roomId,
        wardId,
        organizationId
      );

    if (!roomExists) {
      throw new ValidationError(
        'The selected room does not belong to the selected ward.'
      );
    }
  }

  if (
    locationId
  ) {
    const locationExists =
      await repository.locationBelongsToWardFacility(
        locationId,
        wardId,
        organizationId
      );

    if (!locationExists) {
      throw new ValidationError(
        'The selected location does not belong to the ward facility.'
      );
    }
  }

  try {
    const row =
      await repository.updateBed(
        organizationId,
        bedId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Bed '${bedId}' was not found in this organization.`
      );
    }

    return mapBedRowToBed(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'Another bed already uses this bed number in the selected ward.'
      );
    }

    throw error;
  }
}

export async function deleteBedService(
  organizationId: string,
  bedId: string
): Promise<Bed> {
  const existing =
    await repository.findBedById(
      organizationId,
      bedId
    );

  if (!existing) {
    throw new NotFoundError(
      `Bed '${bedId}' was not found in this organization.`
    );
  }

  const row =
    await repository.deleteBed(
      organizationId,
      bedId
    );

  if (!row) {
    throw new NotFoundError(
      `Bed '${bedId}' was not found in this organization.`
    );
  }

  return mapBedRowToBed(
    row
  );
}
