/**
 * src/modules/users/user.controller.ts
 *
 * HTTP orchestration layer for Users.
 *
 * Responsibilities:
 * - Authenticate the request
 * - Enforce authorization
 * - Extract organization context
 * - Parse request data
 * - Call the service layer
 * - Return standardized responses
 *
 * No SQL or business logic belongs here.
 */

import { NextRequest } from 'next/server';

import { checkPermission, requirePermission } from '@/lib/authorization';
import { ForbiddenError } from '@/lib/errors';

import { PERMISSIONS } from '@/lib/permission-codes';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service from './user.service';

/**
 * ============================================================
 * USER ENDPOINTS
 * ============================================================
 */

/**
 * POST /api/v1/users
 *
 * Creates an application-user record.
 *
 * Permission:
 * - users.create
 */
export async function createAppUserHandler(
  req: NextRequest
) {
  try {
    const auth = await requirePermission(
      req,
      PERMISSIONS.USERS.CREATE
    );

    const body = await req.json();

    const user =
      await service.createAppUserService(
        body,
        { userId: auth.userId, organizationId: auth.organizationId }
      );

    return successResponse(
      user,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * GET /api/v1/users
 *
 * Searches application users linked to Staff
 * inside the authenticated organization.
 *
 * Permission:
 * - users.read
 */
export async function searchAppUsersHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.USERS.READ
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const rolePermission = await checkPermission(req, PERMISSIONS.USERS.ROLE_READ);
    if (searchParams.roleId && !rolePermission.allowed) {
      throw new ForbiddenError(`You do not have permission to filter user roles. Required permission: '${PERMISSIONS.USERS.ROLE_READ}'.`);
    }
    const result = await service.searchOrganizationUserAccessService(
      auth.organizationId,
      searchParams,
      rolePermission.allowed
    );

    return successResponse(
      result.data,
      200,
      result.meta
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * GET /api/v1/users/:userId
 *
 * Permission:
 * - users.read
 */
export async function getAppUserHandler(
  req: NextRequest,
  {
    userId,
  }: {
    userId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.USERS.READ
      );

    const rolePermission = await checkPermission(req, PERMISSIONS.USERS.ROLE_READ);
    const permissionDetails = await checkPermission(req, PERMISSIONS.ROLES.PERMISSION_READ);
    const user = await service.getOrganizationUserAccessService(
      auth.organizationId,
      userId,
      rolePermission.allowed,
      rolePermission.allowed && permissionDetails.allowed
    );

    return successResponse(
      user
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * PATCH /api/v1/users/:userId
 *
 * Permission:
 * - users.update
 */
export async function updateAppUserHandler(
  req: NextRequest,
  {
    userId,
  }: {
    userId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.USERS.UPDATE
      );

    const body =
      await req.json();

    const user =
      await service.updateAppUserService(
        { userId: auth.userId, organizationId: auth.organizationId },
        userId,
        body
      );

    return successResponse(
      user
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * ============================================================
 * STAFF ↔ USER ENDPOINTS
 * ============================================================
 */

/**
 * GET /api/v1/staff/:staffId/user
 *
 * Permission:
 * - staff.user_link.read
 */
export async function getStaffUserHandler(
  req: NextRequest,
  {
    staffId,
  }: {
    staffId: string;
  }
) {
  try {
    const { organizationId } =
      await requirePermission(
        req,
        PERMISSIONS.STAFF.USER_LINK_READ
      );

    const user =
      await service.getUserForStaffService(
        organizationId,
        staffId
      );

    return successResponse(
      user
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * POST /api/v1/staff/:staffId/user
 *
 * Body:
 * {
 *   "appUserId": "uuid"
 * }
 *
 * Permission:
 * - staff.user_link.manage
 */
export async function linkStaffUserHandler(
  req: NextRequest,
  {
    staffId,
  }: {
    staffId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.STAFF.USER_LINK_MANAGE
      );

    const body =
      await req.json();

    if (
      typeof body !== 'object' ||
      body === null ||
      typeof body.appUserId !== 'string'
    ) {
      return errorResponse(
        new Error(
          'appUserId is required.'
        )
      );
    }

    const user =
      await service.linkUserToStaffService(
        { userId: auth.userId, organizationId: auth.organizationId },
        staffId,
        body.appUserId
      );

    return successResponse(
      user,
      200
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * DELETE /api/v1/staff/:staffId/user
 *
 * Unlinks the account but does NOT delete app_users.
 *
 * Permission:
 * - staff.user_link.manage
 */
export async function unlinkStaffUserHandler(
  req: NextRequest,
  {
    staffId,
  }: {
    staffId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.STAFF.USER_LINK_MANAGE
      );

    await service.unlinkUserFromStaffService(
      { userId: auth.userId, organizationId: auth.organizationId },
      staffId
    );

    return successResponse(
      null,
      200
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
