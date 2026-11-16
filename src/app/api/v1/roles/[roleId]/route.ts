/**
 * src/app/api/v1/roles/[roleId]/route.ts
 *
 * Single-role endpoints.
 *
 * GET   /api/v1/roles/:roleId
 * PATCH /api/v1/roles/:roleId
 */

import { NextRequest } from 'next/server';

import {
  getRoleHandler,
  updateRoleHandler,
} from '@/modules/rbac/rbac.controller';

/**
 * GET /api/v1/roles/:roleId
 */
export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      roleId: string;
    }>;
  }
) {
  const { roleId } = await params;

  return getRoleHandler(req, {
    roleId,
  });
}

/**
 * PATCH /api/v1/roles/:roleId
 */
export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      roleId: string;
    }>;
  }
) {
  const { roleId } = await params;

  return updateRoleHandler(req, {
    roleId,
  });
}