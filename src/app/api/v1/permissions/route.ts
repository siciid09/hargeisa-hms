/**
 * src/app/api/v1/permissions/route.ts
 *
 * Permission collection endpoints.
 *
 * GET  /api/v1/permissions
 * POST /api/v1/permissions
 */

import { NextRequest } from 'next/server';

import {
  createPermissionHandler,
  searchPermissionsHandler,
} from '@/modules/rbac/rbac.controller';

/**
 * GET /api/v1/permissions
 *
 * Lists global permissions.
 */
export async function GET(
  req: NextRequest
) {
  return searchPermissionsHandler(req);
}

/**
 * POST /api/v1/permissions
 *
 * Creates a global permission.
 */
export async function POST(
  req: NextRequest
) {
  return createPermissionHandler(req);
}