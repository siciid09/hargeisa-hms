import { NextRequest } from 'next/server';

import {
  createAntenatalHandler,
  searchAntenatalHandler,
} from '@/modules/antenatal/antenatal.controller';

export async function POST(
  req: NextRequest
) {
  return createAntenatalHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchAntenatalHandler(
    req
  );
}
