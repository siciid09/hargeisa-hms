/**
 * src/modules/rbac/rbac.controller.ts
 *
 * HTTP orchestration layer for RBAC.
 *
 * Phase 5D:
 * - Authentication
 * - Organization context
 * - CRUD / relationship operations
 *
 * Phase 5E:
 * - Permission enforcement
 *
 * Controller responsibilities:
 * - Authenticate the request.
 * - Check authorization.
 * - Obtain organizationId from verified auth context.
 * - Parse request bodies/query parameters.
 * - Call RBAC services.
 * - Return standardized API responses.
 *
 * No SQL belongs here.
 * No database logic belongs here.
 */

import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  PERMISSIONS,
} from '@/lib/permission-codes';

import {
  errorResponse,
  successResponse,
} from '@/lib/response';

import * as service from './rbac.service';

/* ============================================================
 * ROLES
 * ============================================================
 */

/**
 * POST /api/v1/roles
 *
 * Requires:
 * roles.create
 */
export async function createRoleHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ROLES.CREATE
      );

    const body =
      await req.json();

    const role =
      await service.createRoleService(
        auth.organizationId,
        body,
        auth.userId
      );

    return successResponse(
      role,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * GET /api/v1/roles
 *
 * Requires:
 * roles.read
 */
export async function searchRolesHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ROLES.READ
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchRolesService(
        auth.organizationId,
        searchParams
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
 * GET /api/v1/roles/:roleId
 *
 * Requires:
 * roles.read
 */
export async function getRoleHandler(
  req: NextRequest,
  {
    roleId,
  }: {
    roleId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ROLES.READ
      );

    const role =
      await service.getRoleService(
        auth.organizationId,
        roleId
      );

    return successResponse(
      role,
      200
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * PATCH /api/v1/roles/:roleId
 *
 * Requires:
 * roles.update
 */
export async function updateRoleHandler(
  req: NextRequest,
  {
    roleId,
  }: {
    roleId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ROLES.UPDATE
      );

    const body =
      await req.json();

    const role =
      await service.updateRoleService(
        auth.organizationId,
        roleId,
        body,
        auth.userId
      );

    return successResponse(
      role,
      200
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/* ============================================================
 * PERMISSIONS
 * ============================================================
 */

/**
 * POST /api/v1/permissions
 *
 * Requires:
 * permissions.create
 *
 * Permissions are global in the current database design.
 */
export async function createPermissionHandler(
  req: NextRequest
) {
  try {
    await requirePermission(
      req,
      PERMISSIONS.PERMISSIONS.CREATE
    );

    const body =
      await req.json();

    const permission =
      await service.createPermissionService(
        body
      );

    return successResponse(
      permission,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * GET /api/v1/permissions
 *
 * Requires:
 * permissions.read
 */
export async function searchPermissionsHandler(
  req: NextRequest
) {
  try {
    await requirePermission(
      req,
      PERMISSIONS.PERMISSIONS.READ
    );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchPermissionsService(
        searchParams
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
 * GET /api/v1/permissions/:permissionId
 *
 * Requires:
 * permissions.read
 */
export async function getPermissionHandler(
  req: NextRequest,
  {
    permissionId,
  }: {
    permissionId: string;
  }
) {
  try {
    await requirePermission(
      req,
      PERMISSIONS.PERMISSIONS.READ
    );

    const permission =
      await service.getPermissionService(
        permissionId
      );

    return successResponse(
      permission,
      200
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * PATCH /api/v1/permissions/:permissionId
 *
 * Requires:
 * permissions.update
 */
export async function updatePermissionHandler(
  req: NextRequest,
  {
    permissionId,
  }: {
    permissionId: string;
  }
) {
  try {
    await requirePermission(
      req,
      PERMISSIONS.PERMISSIONS.UPDATE
    );

    const body =
      await req.json();

    const permission =
      await service.updatePermissionService(
        permissionId,
        body
      );

    return successResponse(
      permission,
      200
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/* ============================================================
 * ROLE → PERMISSION
 * ============================================================
 */

/**
 * GET /api/v1/roles/:roleId/permissions
 *
 * Requires:
 * roles.permission.read
 */
export async function getRolePermissionsHandler(
  req: NextRequest,
  {
    roleId,
  }: {
    roleId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ROLES.PERMISSION_READ
      );

    const permissions =
      await service.getRolePermissionsService(
        auth.organizationId,
        roleId
      );

    return successResponse(
      permissions,
      200
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * POST /api/v1/roles/:roleId/permissions
 *
 * Requires:
 * roles.permission.manage
 */
export async function assignPermissionHandler(
  req: NextRequest,
  {
    roleId,
  }: {
    roleId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ROLES.PERMISSION_MANAGE
      );

    const body =
      await req.json();

    const permission =
      await service.assignPermissionService(
        auth.organizationId,
        roleId,
        body,
        auth.userId
      );

    return successResponse(
      permission,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/** Replace the complete role permission set in one transaction. */
export async function updateRolePermissionsHandler(
  req: NextRequest,
  { roleId }: { roleId: string }
) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ROLES.PERMISSION_MANAGE);
    const body = await req.json();
    const permissions = await service.updateRolePermissionsService(
      auth.organizationId,
      roleId,
      body,
      auth.userId
    );
    return successResponse(permissions, 200);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * DELETE /api/v1/roles/:roleId/permissions/:permissionId
 *
 * Requires:
 * roles.permission.manage
 */
export async function removePermissionHandler(
  req: NextRequest,
  {
    roleId,
    permissionId,
  }: {
    roleId: string;
    permissionId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ROLES.PERMISSION_MANAGE
      );

    await service.removePermissionService(
      auth.organizationId,
      roleId,
      permissionId,
      auth.userId
    );

    return successResponse(
      null,
      200
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/* ============================================================
 * USER → ROLE
 * ============================================================
 */

/**
 * GET /api/v1/users/:userId/roles
 *
 * Requires:
 * users.role.read
 */
export async function getUserRolesHandler(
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
        PERMISSIONS.USERS.ROLE_READ
      );

    const roles =
      await service.getUserRolesService(
        auth.organizationId,
        userId
      );

    return successResponse(
      roles,
      200
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * POST /api/v1/users/:userId/roles
 *
 * Requires:
 * users.role.manage
 */
export async function createUserRoleHandler(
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
        PERMISSIONS.USERS.ROLE_MANAGE
      );

    const body =
      await req.json();

    const userRole =
      await service.createUserRoleService(
        auth.organizationId,
        userId,
        body,
        auth.userId
      );

    return successResponse(
      userRole,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * PATCH /api/v1/users/:userId/roles/:userRoleId
 *
 * Requires:
 * users.role.manage
 */
export async function updateUserRoleHandler(
  req: NextRequest,
  {
    userId,
    userRoleId,
  }: {
    userId: string;
    userRoleId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.USERS.ROLE_MANAGE
      );

    const body =
      await req.json();

    const userRole =
      await service.updateUserRoleService(
        auth.organizationId,
        userId,
        userRoleId,
        body,
        auth.userId
      );

    return successResponse(
      userRole,
      200
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

/**
 * DELETE /api/v1/users/:userId/roles/:userRoleId
 *
 * Requires:
 * users.role.manage
 */
export async function deleteUserRoleHandler(
  req: NextRequest,
  {
    userId,
    userRoleId,
  }: {
    userId: string;
    userRoleId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.USERS.ROLE_MANAGE
      );

    await service.deleteUserRoleService(
      auth.organizationId,
      userId,
      userRoleId,
      auth.userId
    );

    return successResponse(
      null,
      200
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
