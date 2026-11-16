import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createRoomSchema,
  updateRoomSchema,
  roomSearchSchema,
} from './room.validation';

import {
  mapRoomRowToRoom,
} from './room.mapper';

import * as repository
  from './room.repository';

import type {
  CreateRoomDTO,
  UpdateRoomDTO,
  Room,
  RoomListResult,
} from './room.types';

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

export async function createRoomService(
  organizationId: string,
  payload: unknown
): Promise<Room> {
  const validation =
    createRoomSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid room data.',
      validation.error.issues
    );
  }

  const data:
    CreateRoomDTO =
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
      await repository.createRoom(
        data
      );

    return mapRoomRowToRoom(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Room number '${data.roomNumber}' already exists in this ward.`
      );
    }

    throw error;
  }
}

export async function getRoomService(
  organizationId: string,
  roomId: string
): Promise<Room> {
  const row =
    await repository.findRoomById(
      organizationId,
      roomId
    );

  if (!row) {
    throw new NotFoundError(
      `Room '${roomId}' was not found in this organization.`
    );
  }

  return mapRoomRowToRoom(
    row
  );
}

export async function searchRoomsService(
  organizationId: string,
  queryParams: unknown,
  routeWardId?: string
): Promise<RoomListResult> {
  const validation =
    roomSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid room search parameters.',
      validation.error.issues
    );
  }

  const {
    wardId,
    locationId,
    roomNumber,
    roomType,
    active,
    q,
    page,
    limit,
  } = validation.data;

  if (
    routeWardId &&
    wardId &&
    routeWardId !== wardId
  ) {
    throw new ValidationError(
      'Ward ID in the query does not match the route ward ID.'
    );
  }

  const targetWardId =
    routeWardId ??
    wardId;

  if (
    targetWardId
  ) {
    const wardExists =
      await repository.wardBelongsToOrganization(
        targetWardId,
        organizationId
      );

    if (!wardExists) {
      throw new NotFoundError(
        `Ward '${targetWardId}' was not found in this organization.`
      );
    }
  }

  if (
    targetWardId &&
    locationId
  ) {
    const locationExists =
      await repository.locationBelongsToWardFacility(
        locationId,
        targetWardId,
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
    await repository.searchRooms(
      organizationId,
      {
        wardId:
          targetWardId,
        locationId,
        roomNumber,
        roomType,
        active,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapRoomRowToRoom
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

export async function updateRoomService(
  organizationId: string,
  roomId: string,
  payload: unknown
): Promise<Room> {
  const validation =
    updateRoomSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid room update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findRoomById(
      organizationId,
      roomId
    );

  if (!existing) {
    throw new NotFoundError(
      `Room '${roomId}' was not found in this organization.`
    );
  }

  const data:
    UpdateRoomDTO =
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

  const locationId =
    data.locationId !== undefined
      ? data.locationId
      : existing.location_id;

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
      await repository.updateRoom(
        organizationId,
        roomId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Room '${roomId}' was not found in this organization.`
      );
    }

    return mapRoomRowToRoom(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'Another room already uses this room number in the selected ward.'
      );
    }

    throw error;
  }
}

export async function deleteRoomService(
  organizationId: string,
  roomId: string
): Promise<Room> {
  const existing =
    await repository.findRoomById(
      organizationId,
      roomId
    );

  if (!existing) {
    throw new NotFoundError(
      `Room '${roomId}' was not found in this organization.`
    );
  }

  const row =
    await repository.deleteRoom(
      organizationId,
      roomId
    );

  if (!row) {
    throw new NotFoundError(
      `Room '${roomId}' was not found in this organization.`
    );
  }

  return mapRoomRowToRoom(
    row
  );
}