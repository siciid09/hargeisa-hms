/**
 * src/app/api/v1/users/[userId]/roles/[userRoleId]/route.ts
 *
 * Single User ↔ Role assignment endpoints.
 *
 * PATCH  /api/v1/users/:userId/roles/:userRoleId
 * DELETE /api/v1/users/:userId/roles/:userRoleId
 */

import { NextRequest } from 'next/server';

import {
  updateUserRoleHandler,
  deleteUserRoleHandler,
} from '@/modules/rbac/rbac.controller';

/**
 * PATCH /api/v1/users/:userId/roles/:userRoleId
 */
export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      userId: string;
      userRoleId: string;
    }>;
  }
) {
  const {
    userId,
    userRoleId,
  } = await params;

  return updateUserRoleHandler(req, {
    userId,
    userRoleId,
  });
}

/**
 * DELETE /api/v1/users/:userId/roles/:userRoleId
 */
export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      userId: string;
      userRoleId: string;
    }>;
  }
) {
  const {
    userId,
    userRoleId,
  } = await params;

  return deleteUserRoleHandler(req, {
    userId,
    userRoleId,
  });
}