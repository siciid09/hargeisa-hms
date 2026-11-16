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

import * as service from './location.service';

export async function createLocationHandler(
  req: NextRequest
) {
  try {
    const body =
      await req.json();

    const facilityId =
      typeof body === 'object' &&
      body !== null &&
      typeof body.facilityId === 'string'
        ? body.facilityId
        : null;

    const departmentId =
      typeof body === 'object' &&
      body !== null &&
      typeof body.departmentId === 'string'
        ? body.departmentId
        : null;

    const {
      organizationId,
    } = await requirePermission(
      req,
      PERMISSIONS.LOCATIONS.CREATE,
      {
        facilityId,
        departmentId,
      }
    );

    const location =
      await service.createLocationService(
        organizationId,
        body
      );

    return successResponse(
      location,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchLocationsHandler(
  req: NextRequest
) {
  try {
    const facilityId =
      req.nextUrl.searchParams.get(
        'facilityId'
      );

    const departmentId =
      req.nextUrl.searchParams.get(
        'departmentId'
      );

    const {
      organizationId,
    } = await requirePermission(
      req,
      PERMISSIONS.LOCATIONS.READ,
      {
        facilityId,
        departmentId,
      }
    );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchLocationsService(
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

export async function getLocationHandler(
  req: NextRequest,
  {
    locationId,
  }: {
    locationId: string;
  }
) {
  try {
    const {
      organizationId,
    } = await requirePermission(
      req,
      PERMISSIONS.LOCATIONS.READ
    );

    const location =
      await service.getLocationService(
        organizationId,
        locationId
      );

    return successResponse(
      location
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateLocationHandler(
  req: NextRequest,
  {
    locationId,
  }: {
    locationId: string;
  }
) {
  try {
    const body =
      await req.json();

    const facilityId =
      typeof body === 'object' &&
      body !== null &&
      typeof body.facilityId === 'string'
        ? body.facilityId
        : null;

    const departmentId =
      typeof body === 'object' &&
      body !== null &&
      typeof body.departmentId === 'string'
        ? body.departmentId
        : null;

    const {
      organizationId,
    } = await requirePermission(
      req,
      PERMISSIONS.LOCATIONS.UPDATE,
      {
        facilityId,
        departmentId,
      }
    );

    const location =
      await service.updateLocationService(
        organizationId,
        locationId,
        body
      );

    return successResponse(
      location
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}