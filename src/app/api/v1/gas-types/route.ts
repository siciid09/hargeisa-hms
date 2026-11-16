import { NextRequest } from 'next/server';

import {
  createGasTypeHandler,
  searchGasTypesHandler,
} from '@/modules/gas-types/gas-type.controller';

export async function POST(
  req: NextRequest
) {
  return createGasTypeHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchGasTypesHandler(
    req
  );
}