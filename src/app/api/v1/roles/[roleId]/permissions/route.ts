/**
 * src/app/api/v1/roles/[roleId]/permissions/route.ts
 *
 * Role ↔ Permission endpoints.
 *
 * GET  /api/v1/roles/:roleId/permissions
 * POST /api/v1/roles/:roleId/permissions
 */

import { NextRequest } from 'next/server';

import {
  getRolePermissionsHandler,
  assignPermissionHandler,
  updateRolePermissionsHandler,
} from '@/modules/rbac/rbac.controller';

/**
 * GET /api/v1/roles/:roleId/permissions
 *
 * Returns all permissions assigned to the role.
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

  return getRolePermissionsHandler(req, {
    roleId,
  });
}

/**
 * POST /api/v1/roles/:roleId/permissions
 *
 * Body:
 * {
 *   "permissionId": "uuid"
 * }
 */
export async function POST(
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

  return assignPermissionHandler(req, {
    roleId,
  });
}

/**
 * PUT /api/v1/roles/:roleId/permissions
 * Replaces the complete permission set atomically.
 */
export async function PUT(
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
  return updateRolePermissionsHandler(req, { roleId });
}
