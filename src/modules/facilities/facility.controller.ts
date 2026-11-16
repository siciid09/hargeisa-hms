import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  PERMISSIONS,
} from '@/lib/permission-codes';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service from './facility.service';

export async function createFacilityHandler(
  req: NextRequest
) {
  try {
    const {
      organizationId,
      userId,
    } = await requirePermission(
      req,
      PERMISSIONS.FACILITIES.CREATE
    );

    const body =
      await req.json();

    const facility =
      await service.createFacilityService(
        organizationId,
        userId,
        body
      );

    return successResponse(
      facility,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchFacilitiesHandler(
  req: NextRequest
) {
  try {
    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const facilityId =
      req.nextUrl.searchParams.get(
        'facilityId'
      );

    const {
      organizationId,
    } = await requirePermission(
      req,
      PERMISSIONS.FACILITIES.READ,
      {
        facilityId:
          facilityId ?? null,
      }
    );

    const result =
      await service.searchFacilitiesService(
        organizationId,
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

export async function getFacilityHandler(
  req: NextRequest,
  {
    facilityId,
  }: {
    facilityId: string;
  }
) {
  try {
    const {
      organizationId,
    } = await requirePermission(
      req,
      PERMISSIONS.FACILITIES.READ,
      {
        facilityId,
      }
    );

    const facility =
      await service.getFacilityService(
        organizationId,
        facilityId
      );

    return successResponse(
      facility
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateFacilityHandler(
  req: NextRequest,
  {
    facilityId,
  }: {
    facilityId: string;
  }
) {
  try {
    const {
      organizationId,
      userId,
    } = await requirePermission(
      req,
      PERMISSIONS.FACILITIES.UPDATE,
      {
        facilityId,
      }
    );

    const body =
      await req.json();

    const facility =
      await service.updateFacilityService(
        organizationId,
        userId,
        facilityId,
        body
      );

    return successResponse(
      facility
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
