import { NextRequest } from 'next/server';

import {
  createPostopRecoveryHandler,
  searchPostopRecoveriesHandler,
} from '@/modules/postop-recoveries/postop-recovery.controller';

export async function POST(
  req: NextRequest
) {
  return createPostopRecoveryHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchPostopRecoveriesHandler(
    req
  );
}