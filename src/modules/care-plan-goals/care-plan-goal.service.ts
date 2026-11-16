import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createCarePlanGoalSchema,
  updateCarePlanGoalSchema,
  carePlanGoalSearchSchema,
} from './care-plan-goal.validation';

import {
  mapCarePlanGoalRowToDomain,
} from './care-plan-goal.mapper';

import * as repository
  from './care-plan-goal.repository';

import type {
  CarePlanGoal,
  CarePlanGoalListResult,
  CreateCarePlanGoalDTO,
} from './care-plan-goal.types';

export async function createCarePlanGoalService(
  organizationId: string,
  carePlanId: string,
  payload: unknown
): Promise<CarePlanGoal> {
  const validation =
    createCarePlanGoalSchema.safeParse({
      ...(payload as Record<string, unknown>),
      carePlanId,
    });

  if (!validation.success) {
    throw new ValidationError(
      'Invalid care plan goal data.',
      validation.error.issues
    );
  }

  const data: CreateCarePlanGoalDTO =
    validation.data;

  if (
    data.carePlanId !== carePlanId
  ) {
    throw new ValidationError(
      'Care plan ID in the request does not match the route care plan ID.'
    );
  }

  const carePlanExists =
    await repository.carePlanBelongsToOrganization(
      carePlanId,
      organizationId
    );

  if (!carePlanExists) {
    throw new NotFoundError(
      `Care plan '${carePlanId}' was not found in this organization.`
    );
  }

  const row =
    await repository.createCarePlanGoal(
      data
    );

  return mapCarePlanGoalRowToDomain(
    row
  );
}

export async function getCarePlanGoalService(
  organizationId: string,
  goalId: string
): Promise<CarePlanGoal> {
  if (!goalId) {
    throw new ValidationError(
      'Care plan goal ID is required.'
    );
  }

  const row =
    await repository.findCarePlanGoalById(
      goalId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Care plan goal '${goalId}' was not found in this organization.`
    );
  }

  return mapCarePlanGoalRowToDomain(
    row
  );
}

export async function searchCarePlanGoalsService(
  organizationId: string,
  queryParams: unknown,
  routeCarePlanId?: string
): Promise<CarePlanGoalListResult> {
  const validation =
    carePlanGoalSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid care plan goal search parameters.',
      validation.error.issues
    );
  }

  const {
    carePlanId,
    status,
    targetDateFrom,
    targetDateTo,
    q,
    page,
    limit,
  } = validation.data;

  const targetId =
    routeCarePlanId ??
    carePlanId;

  if (
    routeCarePlanId &&
    carePlanId &&
    routeCarePlanId !== carePlanId
  ) {
    throw new ValidationError(
      'Care plan ID in the query does not match the route care plan ID.'
    );
  }

  if (targetId) {
    const carePlanExists =
      await repository.carePlanBelongsToOrganization(
        targetId,
        organizationId
      );

    if (!carePlanExists) {
      throw new NotFoundError(
        `Care plan '${targetId}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchCarePlanGoals(
      organizationId,
      {
        carePlanId:
          targetId,
        status,
        targetDateFrom,
        targetDateTo,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapCarePlanGoalRowToDomain
      ),
    meta: {
      total: result.total,
      page,
      limit,
      totalPages:
        result.total === 0
          ? 0
          : Math.ceil(
              result.total / limit
            ),
    },
  };
}

export async function updateCarePlanGoalService(
  organizationId: string,
  goalId: string,
  payload: unknown
): Promise<CarePlanGoal> {
  if (!goalId) {
    throw new ValidationError(
      'Care plan goal ID is required.'
    );
  }

  const validation =
    updateCarePlanGoalSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid care plan goal update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findCarePlanGoalById(
      goalId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Care plan goal '${goalId}' was not found in this organization.`
    );
  }

  const row =
    await repository.updateCarePlanGoal(
      goalId,
      organizationId,
      validation.data
    );

  if (!row) {
    throw new NotFoundError(
      `Care plan goal '${goalId}' was not found in this organization.`
    );
  }

  return mapCarePlanGoalRowToDomain(
    row
  );
}

export async function deleteCarePlanGoalService(
  organizationId: string,
  goalId: string
): Promise<CarePlanGoal> {
  if (!goalId) {
    throw new ValidationError(
      'Care plan goal ID is required.'
    );
  }

  const row =
    await repository.deleteCarePlanGoal(
      goalId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Care plan goal '${goalId}' was not found in this organization.`
    );
  }

  return mapCarePlanGoalRowToDomain(
    row
  );
}