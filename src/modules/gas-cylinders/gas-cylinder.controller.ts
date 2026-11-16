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
  getGasCylinderService,
  searchGasCylindersService,
} from './gas-cylinder.service';

/**
 * CREATE
 */

export async function createGasCylinderHandler(
  req: NextRequest
) {
  try {
    await requirePermission(
      req,
      PERMISSIONS.GAS_CYLINDERS.CREATE
    );

    throw new ConflictError('Legacy cylinder creation is disabled. Use /api/v1/medical-gas/cylinders with Idempotency-Key.');
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * LIST / SEARCH
 */

export async function searchGasCylindersHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.GAS_CYLINDERS.READ
      );

    const url =
      new URL(req.url);

    const input = {
      facilityId:
        url.searchParams.get(
          'facilityId'
        ) ?? undefined,

      gasTypeId:
        url.searchParams.get(
          'gasTypeId'
        ) ?? undefined,

      cylinderNumber:
        url.searchParams.get(
          'cylinderNumber'
        ) ?? undefined,

      serialNumber:
        url.searchParams.get(
          'serialNumber'
        ) ?? undefined,

      currentLocationId:
        url.searchParams.get(
          'currentLocationId'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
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
      await searchGasCylindersService(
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

export async function getGasCylinderHandler(
  req: NextRequest,
  gasCylinderId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.GAS_CYLINDERS.READ
      );

    const result =
      await getGasCylinderService(
        auth.organizationId,
        gasCylinderId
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

export async function updateGasCylinderHandler(
  req: NextRequest,
  gasCylinderId: string
) {
  try {
    void gasCylinderId;
    await requirePermission(
      req,
      PERMISSIONS.GAS_CYLINDERS.UPDATE
    );

    throw new ConflictError('Legacy cylinder updates are disabled. Use the controlled Medical Gas cylinder actions.');
  } catch (error) {
    return errorResponse(error);
  }
}
