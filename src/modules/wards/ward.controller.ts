import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service
  from './ward.service';
import { recordAuditEvent } from '@/modules/audit/audit.writer';

const WARD_PERMISSIONS = {
  READ:
    'wards.read',
  CREATE:
    'wards.create',
  UPDATE:
    'wards.update',
  DELETE:
    'wards.delete',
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

export async function createWardHandler(
  req: NextRequest
) {
  try {
    const body =
      await req.json();

    const auth =
      await requirePermission(
        req,
        permission(
          WARD_PERMISSIONS.CREATE
        )
      );

    const ward =
      await service.createWardService(
        auth.organizationId,
        body
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'WARD_CREATED', entityType: 'wards', entityId: ward.id, newValues: ward });

    return successResponse(
      ward,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchWardsHandler(
  req: NextRequest
) {
  try {
    const facilityId =
      req.nextUrl.searchParams.get(
        'facilityId'
      );

    const auth =
      await requirePermission(
        req,
        permission(
          WARD_PERMISSIONS.READ
        )
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchWardsService(
        auth.organizationId,
        searchParams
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

export async function getWardHandler(
  req: NextRequest,
  {
    wardId,
  }: {
    wardId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          WARD_PERMISSIONS.READ
        )
      );

    const ward =
      await service.getWardService(
        auth.organizationId,
        wardId
      );

    return successResponse(
      ward
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateWardHandler(
  req: NextRequest,
  {
    wardId,
  }: {
    wardId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          WARD_PERMISSIONS.UPDATE
        )
      );

    const body =
      await req.json();

    const ward =
      await service.updateWardService(
        auth.organizationId,
        wardId,
        body
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'WARD_UPDATED', entityType: 'wards', entityId: ward.id, newValues: { ...ward, changedFields: Object.keys(body ?? {}) } });

    return successResponse(
      ward
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteWardHandler(
  req: NextRequest,
  {
    wardId,
  }: {
    wardId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          WARD_PERMISSIONS.DELETE
        )
      );

    const ward =
      await service.deleteWardService(
        auth.organizationId,
        wardId
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'WARD_DELETED', entityType: 'wards', entityId: ward.id, oldValues: ward });

    return successResponse(
      ward
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}