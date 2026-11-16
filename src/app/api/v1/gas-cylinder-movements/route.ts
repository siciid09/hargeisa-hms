import { NextRequest } from 'next/server';

import {
  createGasCylinderMovementHandler,
  searchGasCylinderMovementsHandler,
} from '@/modules/gas-cylinder-movements/gas-cylinder-movement.controller';

export async function POST(
  req: NextRequest
) {
  return createGasCylinderMovementHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchGasCylinderMovementsHandler(
    req
  );
}