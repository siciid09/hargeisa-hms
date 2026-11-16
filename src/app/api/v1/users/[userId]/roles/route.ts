/**
 * src/app/api/v1/users/[userId]/roles/route.ts
 *
 * User ↔ Role collection endpoints.
 *
 * GET  /api/v1/users/:userId/roles
 * POST /api/v1/users/:userId/roles
 */

import { NextRequest } from 'next/server';

import {
  getUserRolesHandler,
  createUserRoleHandler,
} from '@/modules/rbac/rbac.controller';

/**
 * GET /api/v1/users/:userId/roles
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

  return getUserRolesHandler(req, {
    userId,
  });
}

/**
 * POST /api/v1/users/:userId/roles
 */
export async function POST(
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

  return createUserRoleHandler(req, {
    userId,
  });
}