import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';
import { ConflictError, ValidationError } from '@/lib/errors';
import { createNursingCarePlan as createCarePlanAtomic, actOnNursingCarePlan } from '@/modules/nursing/nursing-records.service';

import {
  PERMISSIONS,
} from '@/lib/permission-codes';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service
  from './care-plan.service';

export async function createCarePlanHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CARE_PLANS.CREATE
      );

    const body =
      await req.json();

    const carePlan =
      await createCarePlanAtomic(
        auth.organizationId,
        auth.userId,
        body,
        { requestId: req.headers.get('x-request-id') ?? undefined }
      );

    return successResponse(
      carePlan,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchCarePlansHandler(
  req: NextRequest,
  routePatientId?: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CARE_PLANS.READ
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchCarePlansService(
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

export async function getCarePlanHandler(
  req: NextRequest,
  {
    carePlanId,
  }: {
    carePlanId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CARE_PLANS.READ
      );

    const carePlan =
      await service.getCarePlanService(
        auth.organizationId,
        carePlanId
      );

    return successResponse(
      carePlan
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateCarePlanHandler(
  req: NextRequest,
  {
    carePlanId,
  }: {
    carePlanId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CARE_PLANS.UPDATE
      );

    const body =
      await req.json() as { action?: string; status?: string; reason?: string; title?: string; description?: string; reviewDueAt?: string | null; ownerStaffId?: string | null };
    const action = body.action ?? (
      body.status === 'active' ? 'activate' :
      body.status === 'completed' ? 'complete' :
      body.status === 'discontinued' ? 'discontinue' :
      (body.title !== undefined || body.description !== undefined) ? 'revise' : undefined
    );
    if (!action) throw new ValidationError('Use an explicit care plan action.');
    const carePlan =
      await actOnNursingCarePlan(
        auth.organizationId,auth.userId,carePlanId,
        { ...body, action },
        { requestId: req.headers.get('x-request-id') ?? undefined }
      );

    return successResponse(
      carePlan
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteCarePlanHandler(
  req: NextRequest,
  {
    carePlanId,
  }: {
    carePlanId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CARE_PLANS.DELETE
      );

    throw new ConflictError('Care plans are retained as clinical history; use the discontinue or correction workflow.');
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
