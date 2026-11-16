/**
 * src/app/api/v1/roles/route.ts
 *
 * Role collection endpoints.
 *
 * GET  /api/v1/roles
 * POST /api/v1/roles
 */

import { NextRequest } from 'next/server';

import {
  createRoleHandler,
  searchRolesHandler,
} from '@/modules/rbac/rbac.controller';

/**
 * GET /api/v1/roles
 *
 * Lists roles visible to the authenticated organization.
 */
export async function GET(
  req: NextRequest
) {
  return searchRolesHandler(req);
}

/**
 * POST /api/v1/roles
 *
 * Creates an organization-owned role.
 */
export async function POST(
  req: NextRequest
) {
  return createRoleHandler(req);
}