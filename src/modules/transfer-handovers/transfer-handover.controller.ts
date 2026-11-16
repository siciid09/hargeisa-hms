import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service
  from './transfer-handover.service';

const TRANSFER_HANDOVER_PERMISSIONS = {
  READ:
    'transfer_handovers.read',

  CREATE:
    'transfer_handovers.create',

  UPDATE:
    'transfer_handovers.update',

  DELETE:
    'transfer_handovers.delete',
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

export async function createTransferHandoverHandler(
  req: NextRequest,
  transferId: string
) {
  try {
    const body =
      await req.json();

    const auth =
      await requirePermission(
        req,
        permission(
          TRANSFER_HANDOVER_PERMISSIONS.CREATE
        )
      );

    const result =
      await service.createTransferHandoverService(
        auth.organizationId,
        auth.userId,
        transferId,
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

export async function searchTransferHandoversHandler(
  req: NextRequest,
  routeTransferId?: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          TRANSFER_HANDOVER_PERMISSIONS.READ
        )
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchTransferHandoversService(
        auth.organizationId,
        searchParams,
        routeTransferId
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

export async function getTransferHandoverHandler(
  req: NextRequest,
  {
    handoverId,
  }: {
    handoverId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          TRANSFER_HANDOVER_PERMISSIONS.READ
        )
      );

    const result =
      await service.getTransferHandoverService(
        auth.organizationId,
        handoverId
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateTransferHandoverHandler(
  req: NextRequest,
  {
    handoverId,
  }: {
    handoverId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          TRANSFER_HANDOVER_PERMISSIONS.UPDATE
        )
      );

    const body =
      await req.json();

    const result =
      await service.updateTransferHandoverService(
        auth.organizationId,
        handoverId,
        body
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteTransferHandoverHandler(
  req: NextRequest,
  {
    handoverId,
  }: {
    handoverId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          TRANSFER_HANDOVER_PERMISSIONS.DELETE
        )
      );

    const result =
      await service.deleteTransferHandoverService(
        auth.organizationId,
        handoverId
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
