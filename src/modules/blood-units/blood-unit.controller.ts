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
  createBloodUnitService,
  getBloodUnitService,
  searchBloodUnitsService,
  updateBloodUnitService,
} from './blood-unit.service';

import type {
  CreateBloodUnitDto,
  UpdateBloodUnitDto,
} from './blood-unit.types';

export async function createBloodUnitHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_UNITS.CREATE
      );

    const body =
      (await req.json()) as CreateBloodUnitDto;

    const result =
      await createBloodUnitService(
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

export async function searchBloodUnitsHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_UNITS.READ
      );

    const url =
      new URL(req.url);

    const input = {
      donationId:
        url.searchParams.get(
          'donationId'
        ) ?? undefined,

      facilityId:
        url.searchParams.get(
          'facilityId'
        ) ?? undefined,

      unitNumber:
        url.searchParams.get(
          'unitNumber'
        ) ?? undefined,

      componentType:
        url.searchParams.get(
          'componentType'
        ) ?? undefined,

      bloodGroup:
        url.searchParams.get(
          'bloodGroup'
        ) ?? undefined,

      rhesusFactor:
        url.searchParams.get(
          'rhesusFactor'
        ) ?? undefined,

      storageLocationId:
        url.searchParams.get(
          'storageLocationId'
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
      await searchBloodUnitsService(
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

export async function getBloodUnitHandler(
  req: NextRequest,
  bloodUnitId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_UNITS.READ
      );

    const result =
      await getBloodUnitService(
        auth.organizationId,
        bloodUnitId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateBloodUnitHandler(
  req: NextRequest,
  bloodUnitId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_UNITS.UPDATE
      );

    const body =
      (await req.json()) as UpdateBloodUnitDto;

    const result =
      await updateBloodUnitService(
        auth.organizationId,
        bloodUnitId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}