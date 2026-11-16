import { NextRequest } from 'next/server';

import {
  getPostpartumHandler,
  updatePostpartumHandler,
} from '@/modules/postpartum/postpartum.controller';

interface RouteContext {
  params: Promise<{
    postpartumId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    postpartumId,
  } = await context.params;

  return getPostpartumHandler(
    req,
    postpartumId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    postpartumId,
  } = await context.params;

  return updatePostpartumHandler(
    req,
    postpartumId
  );
}
