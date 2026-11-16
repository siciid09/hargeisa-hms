import { NextRequest } from 'next/server';

import {
  getIcuCareHandler,
  updateIcuCareHandler,
} from '@/modules/icu-care/icu-care.controller';

interface RouteContext {
  params: Promise<{
    icuCareId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    icuCareId,
  } = await context.params;

  return getIcuCareHandler(
    req,
    icuCareId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    icuCareId,
  } = await context.params;

  return updateIcuCareHandler(
    req,
    icuCareId
  );
}