/**
 * src/app/api/v1/users/route.ts
 *
 * User collection endpoints.
 *
 * GET  /api/v1/users
 * POST /api/v1/users
 */

import { NextRequest } from 'next/server';

import {
  createAppUserHandler,
  searchAppUsersHandler,
} from '@/modules/users/user.controller';

/**
 * GET /api/v1/users
 *
 * Returns application users linked to Staff
 * inside the authenticated organization.
 */
export async function GET(
  req: NextRequest
) {
  return searchAppUsersHandler(req);
}

/**
 * POST /api/v1/users
 *
 * Creates a new application-user record.
 */
export async function POST(
  req: NextRequest
) {
  return createAppUserHandler(req);
}