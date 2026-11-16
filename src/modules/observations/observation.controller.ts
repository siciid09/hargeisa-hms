import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  PERMISSIONS,
} from '@/lib/permission-codes';
import { ConflictError } from '@/lib/errors';
import { createNursingObservation as createObservationAtomic } from '@/modules/nursing/nursing-records.service';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service from './observation.service';

export async function createObservationHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.OBSERVATIONS.CREATE
      );

    const body =
      await req.json();

    const observation =
      await createObservationAtomic(
        auth.organizationId,
        auth.userId,
        body,
        { requestId: req.headers.get('x-request-id') ?? undefined }
      );

    return successResponse(
      observation,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchObservationsHandler(
  req: NextRequest,
  routePatientId?: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.OBSERVATIONS.READ
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchObservationsService(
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

export async function getObservationHandler(
  req: NextRequest,
  {
    observationId,
  }: {
    observationId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.OBSERVATIONS.READ
      );

    const observation =
      await service.getObservationService(
        auth.organizationId,
        observationId
      );

    return successResponse(
      observation
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateObservationHandler(
  req: NextRequest,
  {
    observationId,
  }: {
    observationId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.OBSERVATIONS.UPDATE
      );

    throw new ConflictError('Final observations cannot be overwritten. Use the reasoned correction endpoint.');
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteObservationHandler(
  req: NextRequest,
  {
    observationId,
  }: {
    observationId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.OBSERVATIONS.DELETE
      );

    throw new ConflictError('Clinical observations cannot be deleted. Use the reasoned correction workflow.');
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
