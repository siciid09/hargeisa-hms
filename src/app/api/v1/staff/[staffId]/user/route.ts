/**
 * src/app/api/v1/staff/[staffId]/user/route.ts
 *
 * Staff ↔ Application User linking endpoints.
 *
 * GET    /api/v1/staff/:staffId/user
 * POST   /api/v1/staff/:staffId/user
 * DELETE /api/v1/staff/:staffId/user
 */

import { NextRequest } from 'next/server';

import {
  getStaffUserHandler,
  linkStaffUserHandler,
  unlinkStaffUserHandler,
} from '@/modules/users/user.controller';

/**
 * GET /api/v1/staff/:staffId/user
 *
 * Returns the application user currently linked
 * to the Staff member.
 */
export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      staffId: string;
    }>;
  }
) {
  const { staffId } = await params;

  return getStaffUserHandler(req, {
    staffId,
  });
}

/**
 * POST /api/v1/staff/:staffId/user
 *
 * Links an existing application user to Staff.
 *
 * Body:
 * {
 *   "appUserId": "uuid"
 * }
 */
export async function POST(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      staffId: string;
    }>;
  }
) {
  const { staffId } = await params;

  return linkStaffUserHandler(req, {
    staffId,
  });
}

/**
 * DELETE /api/v1/staff/:staffId/user
 *
 * Removes the Staff ↔ app_user link.
 *
 * The app_users record itself is not deleted.
 */
export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      staffId: string;
    }>;
  }
) {
  const { staffId } = await params;

  return unlinkStaffUserHandler(req, {
    staffId,
  });
}