import { NextRequest } from 'next/server';

import {
  getLaborHandler,
  updateLaborHandler,
} from '@/modules/labor/labor.controller';

interface RouteContext {
  params: Promise<{
    laborId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    laborId,
  } = await context.params;

  return getLaborHandler(
    req,
    laborId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    laborId,
  } = await context.params;

  return updateLaborHandler(
    req,
    laborId
  );
}
