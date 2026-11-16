import { NextRequest } from 'next/server';

import {
  getLabResultHandler,
  updateLabResultHandler,
} from '@/modules/lab-results/lab-result.controller';

interface RouteContext {
  params: Promise<{
    labResultId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    labResultId,
  } = await context.params;

  return getLabResultHandler(
    req,
    labResultId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    labResultId,
  } = await context.params;

  return updateLabResultHandler(
    req,
    labResultId
  );
}