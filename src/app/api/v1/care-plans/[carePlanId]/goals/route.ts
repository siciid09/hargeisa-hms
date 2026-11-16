import { NextRequest } from 'next/server';

import {
  createCarePlanGoalHandler,
  searchCarePlanGoalsHandler,
} from '@/modules/care-plan-goals/care-plan-goal.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      carePlanId: string;
    }>;
  }
) {
  const {
    carePlanId,
  } = await params;

  return searchCarePlanGoalsHandler(
    req,
    {
      carePlanId,
    }
  );
}

export async function POST(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      carePlanId: string;
    }>;
  }
) {
  const {
    carePlanId,
  } = await params;

  return createCarePlanGoalHandler(
    req,
    {
      carePlanId,
    }
  );
}