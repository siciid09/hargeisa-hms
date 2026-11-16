import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';
import { ConflictError } from '@/lib/errors';
import { createNursingCarePlanGoal, correctNursingCarePlanGoal } from '@/modules/nursing/nursing-records.service';

import {
  PERMISSIONS,
} from '@/lib/permission-codes';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service
  from './care-plan-goal.service';

import * as repository
  from './care-plan-goal.repository';

export async function createCarePlanGoalHandler(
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
        PERMISSIONS.CARE_PLAN_GOALS.CREATE
      );

    const body =
      await req.json();

    const goal =
      await createNursingCarePlanGoal(
        auth.organizationId,
        auth.userId,
        { ...body, carePlanId },
        { requestId: req.headers.get('x-request-id') ?? undefined }
      );

    return successResponse(
      goal,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchCarePlanGoalsHandler(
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
        PERMISSIONS.CARE_PLAN_GOALS.READ
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchCarePlanGoalsService(
        auth.organizationId,
        searchParams,
        carePlanId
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

export async function getCarePlanGoalHandler(
  req: NextRequest,
  {
    goalId,
  }: {
    goalId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CARE_PLAN_GOALS.READ
      );

    const scope =
      await repository.findCarePlanGoalScope(
        goalId,
        auth.organizationId
      );

    if (!scope) {
      throw new Error(
        `Care plan goal '${goalId}' was not found in this organization.`
      );
    }

    const goal =
      await service.getCarePlanGoalService(
        auth.organizationId,
        goalId
      );

    return successResponse(
      goal
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateCarePlanGoalHandler(
  req: NextRequest,
  {
    goalId,
  }: {
    goalId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CARE_PLAN_GOALS.UPDATE
      );

    const body =
      await req.json();

    const goal =
      await correctNursingCarePlanGoal(
        auth.organizationId,
        auth.userId,
        goalId,
        body,
        { requestId: req.headers.get('x-request-id') ?? undefined }
      );

    return successResponse(
      goal
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteCarePlanGoalHandler(
  req: NextRequest,
  {
    goalId,
  }: {
    goalId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CARE_PLAN_GOALS.DELETE
      );

    throw new ConflictError('Care plan goal history cannot be deleted. Use a reasoned correction or status transition.');
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
