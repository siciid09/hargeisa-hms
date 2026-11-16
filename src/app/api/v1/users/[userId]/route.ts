/**
 * src/app/api/v1/users/[userId]/route.ts
 *
 * Single application-user endpoints.
 *
 * GET   /api/v1/users/:userId
 * PATCH /api/v1/users/:userId
 */

import { NextRequest } from 'next/server';

import {
  getAppUserHandler,
  updateAppUserHandler,
} from '@/modules/users/user.controller';

/**
 * GET /api/v1/users/:userId
 *
 * Next.js 16 dynamic route params are asynchronous.
 */
export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      userId: string;
    }>;
  }
) {
  const { userId } = await params;

  return getAppUserHandler(req, {
    userId,
  });
}

/**
 * PATCH /api/v1/users/:userId
 */
export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      userId: string;
    }>;
  }
) {
  const { userId } = await params;

  return updateAppUserHandler(req, {
    userId,
  });
}