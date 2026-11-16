import { NextRequest } from 'next/server';

import {
  getIcuBedHandler,
  updateIcuBedHandler,
} from '@/modules/icu-beds/icu-bed.controller';

interface RouteContext {
  params: Promise<{
    icuBedId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    icuBedId,
  } = await context.params;

  return getIcuBedHandler(
    req,
    icuBedId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    icuBedId,
  } = await context.params;

  return updateIcuBedHandler(
    req,
    icuBedId
  );
}