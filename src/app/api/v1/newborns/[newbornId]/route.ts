import { NextRequest } from 'next/server';

import {
  getNewbornHandler,
  updateNewbornHandler,
} from '@/modules/newborns/newborn.controller';

interface RouteContext {
  params: Promise<{
    newbornId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    newbornId,
  } = await context.params;

  return getNewbornHandler(
    req,
    newbornId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    newbornId,
  } = await context.params;

  return updateNewbornHandler(
    req,
    newbornId
  );
}
