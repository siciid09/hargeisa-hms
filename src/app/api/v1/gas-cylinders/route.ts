import { NextRequest } from 'next/server';

import {
  createGasCylinderHandler,
  searchGasCylindersHandler,
} from '@/modules/gas-cylinders/gas-cylinder.controller';

export async function POST(
  req: NextRequest
) {
  return createGasCylinderHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchGasCylindersHandler(
    req
  );
}