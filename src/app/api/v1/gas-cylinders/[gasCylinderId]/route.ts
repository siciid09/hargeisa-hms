import { NextRequest } from 'next/server';

import {
  getGasCylinderHandler,
  updateGasCylinderHandler,
} from '@/modules/gas-cylinders/gas-cylinder.controller';

interface RouteContext {
  params: Promise<{
    gasCylinderId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    gasCylinderId,
  } = await context.params;

  return getGasCylinderHandler(
    req,
    gasCylinderId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    gasCylinderId,
  } = await context.params;

  return updateGasCylinderHandler(
    req,
    gasCylinderId
  );
}