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
  createOperatingTheatreService,
  getOperatingTheatreService,
  searchOperatingTheatresService,
  updateOperatingTheatreService,
} from './operating-theatre.service';

import type {
  CreateOperatingTheatreDto,
  UpdateOperatingTheatreDto,
} from './operating-theatre.types';

/**
 * CREATE
 */

export async function createOperatingTheatreHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.OPERATING_THEATRES.CREATE
      );

    const body =
      (await req.json()) as CreateOperatingTheatreDto;

    const result =
      await createOperatingTheatreService(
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

export async function searchOperatingTheatresHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.OPERATING_THEATRES.READ
      );

    const url =
      new URL(req.url);

    const input = {
      facilityId:
        url.searchParams.get(
          'facilityId'
        ) ?? undefined,

      departmentId:
        url.searchParams.get(
          'departmentId'
        ) ?? undefined,

      parentLocationId:
        url.searchParams.get(
          'parentLocationId'
        ) ?? undefined,

      code:
        url.searchParams.get(
          'code'
        ) ?? undefined,

      name:
        url.searchParams.get(
          'name'
        ) ?? undefined,

      floor:
        url.searchParams.get(
          'floor'
        ) ?? undefined,

      active:
        url.searchParams.get(
          'active'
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
      await searchOperatingTheatresService(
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

export async function getOperatingTheatreHandler(
  req: NextRequest,
  operatingTheatreId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.OPERATING_THEATRES.READ
      );

    const result =
      await getOperatingTheatreService(
        auth.organizationId,
        operatingTheatreId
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

export async function updateOperatingTheatreHandler(
  req: NextRequest,
  operatingTheatreId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.OPERATING_THEATRES.UPDATE
      );

    const body =
      (await req.json()) as UpdateOperatingTheatreDto;

    const result =
      await updateOperatingTheatreService(
        auth.organizationId,
        operatingTheatreId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}