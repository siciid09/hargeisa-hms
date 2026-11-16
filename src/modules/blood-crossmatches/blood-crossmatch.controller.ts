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

import {
  createBloodCrossmatchService,
  getBloodCrossmatchService,
  searchBloodCrossmatchesService,
  updateBloodCrossmatchService,
} from './blood-crossmatch.service';

import type {
  CreateBloodCrossmatchDto,
  UpdateBloodCrossmatchDto,
} from './blood-crossmatch.types';

/**
 * CREATE
 */

export async function createBloodCrossmatchHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_CROSSMATCHES.CREATE
      );

    const body =
      (await req.json()) as CreateBloodCrossmatchDto;

    const result =
      await createBloodCrossmatchService(
        auth.organizationId,
        body
      );

    return successResponse(
      result,
      201
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * LIST / SEARCH
 */

export async function searchBloodCrossmatchesHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_CROSSMATCHES.READ
      );

    const url =
      new URL(req.url);

    const input = {
      bloodRequestId:
        url.searchParams.get(
          'bloodRequestId'
        ) ?? undefined,

      bloodUnitId:
        url.searchParams.get(
          'bloodUnitId'
        ) ?? undefined,

      testedByStaffId:
        url.searchParams.get(
          'testedByStaffId'
        ) ?? undefined,

      compatible:
        url.searchParams.get(
          'compatible'
        ) ?? undefined,

      result:
        url.searchParams.get(
          'result'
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
      await searchBloodCrossmatchesService(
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

export async function getBloodCrossmatchHandler(
  req: NextRequest,
  bloodCrossmatchId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_CROSSMATCHES.READ
      );

    const result =
      await getBloodCrossmatchService(
        auth.organizationId,
        bloodCrossmatchId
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

export async function updateBloodCrossmatchHandler(
  req: NextRequest,
  bloodCrossmatchId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_CROSSMATCHES.UPDATE
      );

    const body =
      (await req.json()) as UpdateBloodCrossmatchDto;

    const result =
      await updateBloodCrossmatchService(
        auth.organizationId,
        bloodCrossmatchId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}