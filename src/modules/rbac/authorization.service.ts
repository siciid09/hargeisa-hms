/**
 * src/modules/rbac/authorization.service.ts
 *
 * Business authorization logic for Phase 6E.
 *
 * This layer determines whether an authenticated user
 * has a requested permission within the requested scope.
 *
 * Database access remains inside authorization.repository.ts.
 */

import {
  ForbiddenError,
} from '@/lib/errors';
import type { PoolClient } from 'pg';

import type {
  PermissionCheckInput,
  AuthorizationResult,
  PermissionCode,
} from '@/lib/authorization.types';

import * as repository
  from './authorization.repository';

/** Transaction-bound permission check at the resource's facility/department scope. */
export async function hasPermissionForActor(
  client: PoolClient,
  authUserId: string,
  organizationId: string,
  permission: PermissionCode,
  facilityId: string,
  departmentId?: string | null,
): Promise<boolean> {
  return repository.hasPermissionForActor(client, authUserId, organizationId, permission, facilityId, departmentId ?? null);
}

export async function getUnscopedPermissionCodes(
  auth: PermissionCheckInput['auth']
): Promise<string[]> {
  return repository.findUnscopedUserPermissionCodes(
    getAuthenticatedUserId(auth),
    getAuthenticatedOrganizationId(auth)
  );
}

/**
 * Extracts the Supabase Auth user ID from the
 * authenticated application context.
 *
 * This must match:
 *
 * auth.users.id
 *      ↓
 * app_users.auth_user_id
 */
function getAuthenticatedUserId(
  auth: PermissionCheckInput['auth']
): string {
  const authRecord =
    auth as unknown as Record<
      string,
      unknown
    >;

  const userId =
    authRecord.userId;

  if (
    typeof userId !== 'string' ||
    userId.length === 0
  ) {
    throw new Error(
      'Authenticated user ID is missing from the authorization context.'
    );
  }

  return userId;
}

/**
 * Extracts the authenticated organization ID.
 */
function getAuthenticatedOrganizationId(
  auth: PermissionCheckInput['auth']
): string {
  const authRecord =
    auth as unknown as Record<
      string,
      unknown
    >;

  const organizationId =
    authRecord.organizationId;

  if (
    typeof organizationId !== 'string' ||
    organizationId.length === 0
  ) {
    throw new Error(
      'Authenticated organization ID is missing from the authorization context.'
    );
  }

  return organizationId;
}

/**
 * Normalizes an optional UUID scope value.
 */
function normalizeScopeValue(
  value: string | null | undefined
): string | null {
  if (
    typeof value !== 'string' ||
    value.length === 0
  ) {
    return null;
  }

  return value;
}

/**
 * Checks whether the authenticated user has one
 * permission within the requested scope.
 *
 * This function does not throw when authorization is denied.
 * It returns a structured AuthorizationResult instead.
 */
export async function checkPermissionService(
  input: PermissionCheckInput
): Promise<AuthorizationResult> {
  const authUserId =
    getAuthenticatedUserId(
      input.auth
    );

  const organizationId =
    getAuthenticatedOrganizationId(
      input.auth
    );

  const facilityId =
    normalizeScopeValue(
      input.facilityId
    );

  const departmentId =
    normalizeScopeValue(
      input.departmentId
    );

  /**
   * First establish organization membership.
   *
   * app_users is not organization-owned in the
   * current database design, so Staff provides
   * the organization boundary.
   */
  const belongsToOrganization =
    await repository.userBelongsToOrganization(
      authUserId,
      organizationId
    );

  if (!belongsToOrganization) {
    return {
      allowed: false,
      permission:
        input.permission,
      matchedRoleIds: [],
      reason:
        'organization_mismatch',
    };
  }

  /**
   * Find active role assignments that grant
   * the requested permission and satisfy the
   * requested facility/department scope.
   */
  const assignments =
    await repository.checkUserPermission(
      authUserId,
      organizationId,
      input.permission,
      facilityId,
      departmentId
    );

  if (
    assignments.length === 0
  ) {
    /**
     * When the request is scoped, distinguish
     * scope mismatch from a completely missing
     * permission where possible.
     *
     * The repository already filters by scope,
     * so no matching assignment means that the
     * requested permission is not available in
     * this organization/scope.
     */
    if (departmentId) {
      return {
        allowed: false,
        permission:
          input.permission,
        matchedRoleIds: [],
        reason:
          'department_mismatch',
      };
    }

    if (facilityId) {
      return {
        allowed: false,
        permission:
          input.permission,
        matchedRoleIds: [],
        reason:
          'facility_mismatch',
      };
    }

    return {
      allowed: false,
      permission:
        input.permission,
      matchedRoleIds: [],
      reason:
        'missing_permission',
    };
  }

  /**
   * Return distinct role IDs that granted
   * the requested permission.
   */
  const matchedRoleIds =
    Array.from(
      new Set(
        assignments.map(
          (assignment) =>
            assignment.role_id
        )
      )
    );

  return {
    allowed: true,
    permission:
      input.permission,
    matchedRoleIds,
  };
}

/**
 * Requires one permission and throws
 * ForbiddenError when authorization fails.
 */
export async function requirePermissionService(
  input: PermissionCheckInput
): Promise<AuthorizationResult> {
  const result =
    await checkPermissionService(
      input
    );

  if (!result.allowed) {
    throw new ForbiddenError(
      `You do not have permission to perform this action. Required permission: '${input.permission}'.`
    );
  }

  return result;
}

/**
 * Checks multiple permissions and returns
 * the individual authorization results.
 */
export async function checkPermissionsService(
  input: {
    auth: PermissionCheckInput['auth'];
    permissions: PermissionCode[];
    facilityId?: string | null;
    departmentId?: string | null;
  }
): Promise<AuthorizationResult[]> {
  return Promise.all(
    input.permissions.map(
      (permission) =>
        checkPermissionService({
          auth:
            input.auth,
          permission,
          facilityId:
            input.facilityId ??
            null,
          departmentId:
            input.departmentId ??
            null,
        })
    )
  );
}

/**
 * Requires at least one of the supplied permissions.
 */
export async function requireAnyPermissionService(
  input: {
    auth: PermissionCheckInput['auth'];
    permissions: PermissionCode[];
    facilityId?: string | null;
    departmentId?: string | null;
  }
): Promise<AuthorizationResult[]> {
  if (
    input.permissions.length === 0
  ) {
    throw new Error(
      'requireAnyPermissionService requires at least one permission.'
    );
  }

  const results =
    await checkPermissionsService(
      input
    );

  const allowed =
    results.some(
      (result) =>
        result.allowed
    );

  if (!allowed) {
    throw new ForbiddenError(
      'You do not have any of the required permissions.'
    );
  }

  return results;
}

/**
 * Requires all supplied permissions.
 */
export async function requireAllPermissionsService(
  input: {
    auth: PermissionCheckInput['auth'];
    permissions: PermissionCode[];
    facilityId?: string | null;
    departmentId?: string | null;
  }
): Promise<AuthorizationResult[]> {
  if (
    input.permissions.length === 0
  ) {
    throw new Error(
      'requireAllPermissionsService requires at least one permission.'
    );
  }

  const results =
    await checkPermissionsService(
      input
    );

  const missing =
    results.find(
      (result) =>
        !result.allowed
    );

  if (missing) {
    throw new ForbiddenError(
      `You do not have all required permissions. Missing permission: '${missing.permission}'.`
    );
  }

  return results;
}

/**
 * Simple boolean permission check.
 */
export async function hasPermissionService(
  input: PermissionCheckInput
): Promise<boolean> {
  const result =
    await checkPermissionService(
      input
    );

  return result.allowed;
}

/**
 * Simple boolean "any permission" check.
 */
export async function hasAnyPermissionService(
  input: {
    auth: PermissionCheckInput['auth'];
    permissions: PermissionCode[];
    facilityId?: string | null;
    departmentId?: string | null;
  }
): Promise<boolean> {
  if (
    input.permissions.length === 0
  ) {
    return false;
  }

  const results =
    await checkPermissionsService(
      input
    );

  return results.some(
    (result) =>
      result.allowed
  );
}

/**
 * Simple boolean "all permissions" check.
 */
export async function hasAllPermissionsService(
  input: {
    auth: PermissionCheckInput['auth'];
    permissions: PermissionCode[];
    facilityId?: string | null;
    departmentId?: string | null;
  }
): Promise<boolean> {
  if (
    input.permissions.length === 0
  ) {
    return true;
  }

  const results =
    await checkPermissionsService(
      input
    );

  return results.every(
    (result) =>
      result.allowed
  );
}
