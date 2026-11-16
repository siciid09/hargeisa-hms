import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service
  from './discharge.service';

const DISCHARGE_PERMISSIONS = {
  READ:
    'discharges.read',

  CREATE:
    'discharges.create',

  UPDATE:
    'discharges.update',

  DELETE:
    'discharges.delete',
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

export async function createDischargeHandler(
  req: NextRequest,
  admissionId: string
) {
  try {
    const body =
      await req.json();

    const auth =
      await requirePermission(
        req,
        permission(
          DISCHARGE_PERMISSIONS.CREATE
        )
      );

    const result =
      await service.createDischargeService(
        auth.organizationId,
        auth.userId,
        admissionId,
        body
      );

    return successResponse(
      result,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchDischargesHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          DISCHARGE_PERMISSIONS.READ
        )
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchDischargesService(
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

export async function getDischargeHandler(
  req: NextRequest,
  {
    dischargeId,
  }: {
    dischargeId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          DISCHARGE_PERMISSIONS.READ
        )
      );

    const result =
      await service.getDischargeService(
        auth.organizationId,
        dischargeId
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateDischargeHandler(
  req: NextRequest,
  {
    dischargeId,
  }: {
    dischargeId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          DISCHARGE_PERMISSIONS.UPDATE
        )
      );

    const body =
      await req.json();

    const result =
      await service.updateDischargeService(
        auth.organizationId,
        dischargeId,
        body
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteDischargeHandler(
  req: NextRequest,
  {
    dischargeId,
  }: {
    dischargeId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          DISCHARGE_PERMISSIONS.DELETE
        )
      );

    const result =
      await service.deleteDischargeService(
        auth.organizationId,
        dischargeId
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getDischargeByAdmissionHandler(
  req: NextRequest,
  admissionId: string
) {
  try {
    const auth = await requirePermission(
      req,
      permission(DISCHARGE_PERMISSIONS.READ)
    );
    const result = await service.getDischargeByAdmissionService(auth.organizationId, admissionId);
    return successResponse(result);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
