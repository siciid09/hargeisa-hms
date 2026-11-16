import { NextRequest } from 'next/server';

import {
  getCarePlanGoalHandler,
  updateCarePlanGoalHandler,
  deleteCarePlanGoalHandler,
} from '@/modules/care-plan-goals/care-plan-goal.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      goalId: string;
    }>;
  }
) {
  const {
    goalId,
  } = await params;

  return getCarePlanGoalHandler(
    req,
    {
      goalId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      goalId: string;
    }>;
  }
) {
  const {
    goalId,
  } = await params;

  return updateCarePlanGoalHandler(
    req,
    {
      goalId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      goalId: string;
    }>;
  }
) {
  const {
    goalId,
  } = await params;

  return deleteCarePlanGoalHandler(
    req,
    {
      goalId,
    }
  );
}