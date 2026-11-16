import { NextRequest } from 'next/server';

import {
  getAntenatalHandler,
  updateAntenatalHandler,
} from '@/modules/antenatal/antenatal.controller';

interface RouteContext {
  params: Promise<{
    antenatalId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    antenatalId,
  } = await context.params;

  return getAntenatalHandler(
    req,
    antenatalId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    antenatalId,
  } = await context.params;

  return updateAntenatalHandler(
    req,
    antenatalId
  );
}
