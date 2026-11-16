import { NextRequest } from 'next/server';

import {
  getPostopRecoveryHandler,
  updatePostopRecoveryHandler,
} from '@/modules/postop-recoveries/postop-recovery.controller';

interface RouteContext {
  params: Promise<{
    postopRecoveryId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    postopRecoveryId,
  } = await context.params;

  return getPostopRecoveryHandler(
    req,
    postopRecoveryId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    postopRecoveryId,
  } = await context.params;

  return updatePostopRecoveryHandler(
    req,
    postopRecoveryId
  );
}