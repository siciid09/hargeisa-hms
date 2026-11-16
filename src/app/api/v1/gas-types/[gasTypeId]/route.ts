import { NextRequest } from 'next/server';

import {
  getGasTypeHandler,
  updateGasTypeHandler,
} from '@/modules/gas-types/gas-type.controller';

interface RouteContext {
  params: Promise<{
    gasTypeId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    gasTypeId,
  } = await context.params;

  return getGasTypeHandler(
    req,
    gasTypeId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    gasTypeId,
  } = await context.params;

  return updateGasTypeHandler(
    req,
    gasTypeId
  );
}