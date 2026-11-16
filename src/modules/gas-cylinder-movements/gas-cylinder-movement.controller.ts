import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  PERMISSIONS,
} from '@/lib/permission-codes';

import {
  errorResponse,
  successResponse,
} from '@/lib/response';
import { ConflictError } from '@/lib/errors';

import {
  getGasCylinderMovementService,
  searchGasCylinderMovementsService,
} from './gas-cylinder-movement.service';

/**
 * CREATE
 */

export async function createGasCylinderMovementHandler(
  req: NextRequest
) {
  try {
    await requirePermission(
      req,
      PERMISSIONS.GAS_CYLINDER_MOVEMENTS.CREATE
    );

    throw new ConflictError('Legacy cylinder movement creation is disabled. Use /api/v1/medical-gas/cylinders/{id}/move with Idempotency-Key and expectedVersion.');
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * LIST / SEARCH
 */

export async function searchGasCylinderMovementsHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.GAS_CYLINDER_MOVEMENTS.READ
      );

    const url =
      new URL(req.url);

    const input = {
      cylinderId:
        url.searchParams.get(
          'cylinderId'
        ) ?? undefined,

      fromLocationId:
        url.searchParams.get(
          'fromLocationId'
        ) ?? undefined,

      toLocationId:
        url.searchParams.get(
          'toLocationId'
        ) ?? undefined,

      movementType:
        url.searchParams.get(
          'movementType'
        ) ?? undefined,

      patientId:
        url.searchParams.get(
          'patientId'
        ) ?? undefined,

      encounterId:
        url.searchParams.get(
          'encounterId'
        ) ?? undefined,

      movedByStaffId:
        url.searchParams.get(
          'movedByStaffId'
        ) ?? undefined,

      limit:
        url.searchParams.get(
          'limit'
        ) ?? undefined,

      offset:
        url.searchParams.get(
          'offset'
        ) ?? undefined,
    };

    const result =
      await searchGasCylinderMovementsService(
        auth.organizationId,
        input
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * GET ONE
 */

export async function getGasCylinderMovementHandler(
  req: NextRequest,
  movementId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.GAS_CYLINDER_MOVEMENTS.READ
      );

    const result =
      await getGasCylinderMovementService(
        auth.organizationId,
        movementId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * UPDATE
 */

export async function updateGasCylinderMovementHandler(
  req: NextRequest,
  movementId: string
) {
  try {
    void movementId;
    await requirePermission(
      req,
      PERMISSIONS.GAS_CYLINDER_MOVEMENTS.UPDATE
    );

    throw new ConflictError('Cylinder movement history is append-only. Create a correction event through the Medical Gas workflow.');
  } catch (error) {
    return errorResponse(error);
  }
}
