import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service
  from './bed.service';

const BED_PERMISSIONS = {
  READ:
    'beds.read',
  CREATE:
    'beds.create',
  UPDATE:
    'beds.update',
  DELETE:
    'beds.delete',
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

export async function createBedHandler(
  req: NextRequest
) {
  try {
    const body =
      await req.json();

    const auth =
      await requirePermission(
        req,
        permission(
          BED_PERMISSIONS.CREATE
        )
      );

    const bed =
      await service.createBedService(
        auth.organizationId,
        body
      );

    return successResponse(
      bed,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchBedsHandler(
  req: NextRequest,
  routeRoomId?: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          BED_PERMISSIONS.READ
        )
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchBedsService(
        auth.organizationId,
        searchParams,
        routeRoomId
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

export async function getBedHandler(
  req: NextRequest,
  {
    bedId,
  }: {
    bedId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          BED_PERMISSIONS.READ
        )
      );

    const bed =
      await service.getBedService(
        auth.organizationId,
        bedId
      );

    return successResponse(
      bed
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateBedHandler(
  req: NextRequest,
  {
    bedId,
  }: {
    bedId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          BED_PERMISSIONS.UPDATE
        )
      );

    const body =
      await req.json();

    const bed =
      await service.updateBedService(
        auth.organizationId,
        bedId,
        body
      );

    return successResponse(
      bed
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteBedHandler(
  req: NextRequest,
  {
    bedId,
  }: {
    bedId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          BED_PERMISSIONS.DELETE
        )
      );

    const bed =
      await service.deleteBedService(
        auth.organizationId,
        bedId
      );

    return successResponse(
      bed
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}