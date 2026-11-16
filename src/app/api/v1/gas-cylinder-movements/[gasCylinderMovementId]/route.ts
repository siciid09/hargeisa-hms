import { NextRequest } from 'next/server';

import {
  getGasCylinderMovementHandler,
  updateGasCylinderMovementHandler,
} from '@/modules/gas-cylinder-movements/gas-cylinder-movement.controller';

interface RouteContext {
  params: Promise<{
    gasCylinderMovementId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    gasCylinderMovementId,
  } = await context.params;

  return getGasCylinderMovementHandler(
    req,
    gasCylinderMovementId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    gasCylinderMovementId,
  } = await context.params;

  return updateGasCylinderMovementHandler(
    req,
    gasCylinderMovementId
  );
}