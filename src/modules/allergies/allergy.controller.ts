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

import * as service
  from './allergy.service';

export async function createAllergyHandler(
  req: NextRequest
) {
  try {
    const body =
      await req.json();

    const patientId =
      typeof body === 'object' &&
      body !== null &&
      typeof body.patientId === 'string'
        ? body.patientId
        : null;

    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ALLERGIES.CREATE
      );

    if (!patientId) {
      return errorResponse(
        new Error(
          'patientId is required.'
        )
      );
    }

    const allergy =
      await service.createAllergyService(
        auth.organizationId,
        body,
        auth.userId
      );

    return successResponse(
      allergy,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchAllergiesHandler(
  req: NextRequest,
  routePatientId?: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ALLERGIES.READ
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchAllergiesService(
        auth.organizationId,
        searchParams,
        routePatientId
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

export async function getAllergyHandler(
  req: NextRequest,
  {
    allergyId,
  }: {
    allergyId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ALLERGIES.READ
      );

    const allergy =
      await service.getAllergyService(
        auth.organizationId,
        allergyId
      );

    return successResponse(
      allergy
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateAllergyHandler(
  req: NextRequest,
  {
    allergyId,
  }: {
    allergyId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ALLERGIES.UPDATE
      );

    const body =
      await req.json();

    const allergy =
      await service.updateAllergyService(
        auth.organizationId,
        allergyId,
        body,
        auth.userId
      );

    return successResponse(
      allergy
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteAllergyHandler(
  req: NextRequest,
  {
    allergyId,
  }: {
    allergyId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ALLERGIES.DELETE
      );

    const allergy =
      await service.deleteAllergyService(
        auth.organizationId,
        allergyId,
        auth.userId
      );

    return successResponse(
      allergy
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
