import { NextRequest } from 'next/server';

import {
  getConditionHandler,
  updateConditionHandler,
  deleteConditionHandler,
} from '@/modules/conditions/condition.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      conditionId: string;
    }>;
  }
) {
  const {
    conditionId,
  } = await params;

  return getConditionHandler(
    req,
    {
      conditionId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      conditionId: string;
    }>;
  }
) {
  const {
    conditionId,
  } = await params;

  return updateConditionHandler(
    req,
    {
      conditionId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      conditionId: string;
    }>;
  }
) {
  const {
    conditionId,
  } = await params;

  return deleteConditionHandler(
    req,
    {
      conditionId,
    }
  );
}