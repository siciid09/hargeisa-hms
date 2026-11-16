import { NextRequest } from 'next/server';

import {
  getSurgeryCaseHandler,
  updateSurgeryCaseHandler,
} from '@/modules/surgery-cases/surgery-case.controller';

interface RouteContext {
  params: Promise<{
    surgeryCaseId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    surgeryCaseId,
  } = await context.params;

  return getSurgeryCaseHandler(
    req,
    surgeryCaseId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    surgeryCaseId,
  } = await context.params;

  return updateSurgeryCaseHandler(
    req,
    surgeryCaseId
  );
}