import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service
  from './room.service';

const ROOM_PERMISSIONS = {
  READ:
    'rooms.read',
  CREATE:
    'rooms.create',
  UPDATE:
    'rooms.update',
  DELETE:
    'rooms.delete',
} as const;

type RequiredPermission =
  Parameters<
    typeof requirePermission
  >[1];

function permission(
  value: string
): RequiredPermission {
  return value as RequiredPermission;
}

export async function createRoomHandler(
  req: NextRequest
) {
  try {
    const body =
      await req.json();

    const auth =
      await requirePermission(
        req,
        permission(
          ROOM_PERMISSIONS.CREATE
        )
      );

    const room =
      await service.createRoomService(
        auth.organizationId,
        body
      );

    return successResponse(
      room,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchRoomsHandler(
  req: NextRequest,
  routeWardId?: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          ROOM_PERMISSIONS.READ
        )
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchRoomsService(
        auth.organizationId,
        searchParams,
        routeWardId
      );

    return successResponse(
      result.data,
      200,
      result.meta
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getRoomHandler(
  req: NextRequest,
  {
    roomId,
  }: {
    roomId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          ROOM_PERMISSIONS.READ
        )
      );

    const room =
      await service.getRoomService(
        auth.organizationId,
        roomId
      );

    return successResponse(
      room
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateRoomHandler(
  req: NextRequest,
  {
    roomId,
  }: {
    roomId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          ROOM_PERMISSIONS.UPDATE
        )
      );

    const body =
      await req.json();

    const room =
      await service.updateRoomService(
        auth.organizationId,
        roomId,
        body
      );

    return successResponse(
      room
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteRoomHandler(
  req: NextRequest,
  {
    roomId,
  }: {
    roomId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          ROOM_PERMISSIONS.DELETE
        )
      );

    const room =
      await service.deleteRoomService(
        auth.organizationId,
        roomId
      );

    return successResponse(
      room
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}