

import type {
  AuthContext,
} from '@/lib/auth';

import type {
  PermissionCode,
} from './permission-codes';

export type {
  PermissionCode,
} from './permission-codes';

/**
 * ============================================================
 * AUTHORIZATION SCOPE
 * ============================================================
 */

export interface AuthorizationScope {
  /**
   * Authenticated organization.
   *
   * This is always required and comes from AuthContext.
   */
  organizationId: string;

  /**
   * Optional facility scope.
   */
  facilityId?: string | null;

  /**
   * Optional department scope.
   */
  departmentId?: string | null;
}

/**
 * ============================================================
 * PERMISSION REQUIREMENT
 * ============================================================
 */

export interface PermissionRequirement {
  permission: PermissionCode;

  /**
   * Optional resource scope.
   *
   * The organization is never supplied by the caller here.
   * It comes from the authenticated AuthContext.
   */
  scope?: {
    facilityId?: string | null;
    departmentId?: string | null;
  };
}

/**
 * ============================================================
 * AUTHORIZATION CONTEXT
 * ============================================================
 */

export interface AuthorizationContext {
  auth: AuthContext;

  scope: AuthorizationScope;

  permission: PermissionCode;

  allowed: boolean;

  matchedRoleIds: string[];

  reason?: AuthorizationDenyReason;
}

/**
 * ============================================================
 * DENIAL REASONS
 * ============================================================
 */

export type AuthorizationDenyReason =
  | 'missing_permission'
  | 'inactive_user'
  | 'inactive_role'
  | 'inactive_assignment'
  | 'assignment_not_started'
  | 'assignment_expired'
  | 'organization_mismatch'
  | 'facility_mismatch'
  | 'department_mismatch';

/**
 * ============================================================
 * AUTHORIZATION RESULT
 * ============================================================
 */

export interface AuthorizationResult {
  allowed: boolean;

  permission: PermissionCode;

  matchedRoleIds: string[];

  reason?: AuthorizationDenyReason;
}

/**
 * ============================================================
 * PERMISSION CHECK INPUT
 * ============================================================
 */

export interface PermissionCheckInput {
  auth: AuthContext;

  permission: PermissionCode;

  facilityId?: string | null;

  departmentId?: string | null;
}

/**
 * ============================================================
 * MULTIPLE PERMISSION RESULT
 * ============================================================
 */

export interface PermissionCheckManyResult {
  allowed: boolean;

  results: AuthorizationResult[];
}

/**
 * ============================================================
 * ANY PERMISSION REQUIREMENT
 * ============================================================
 */

export interface AnyPermissionRequirement {
  permissions: PermissionCode[];

  facilityId?: string | null;

  departmentId?: string | null;
}

/**
 * ============================================================
 * ALL PERMISSION REQUIREMENT
 * ============================================================
 */

export interface AllPermissionRequirement {
  permissions: PermissionCode[];

  facilityId?: string | null;

  departmentId?: string | null;
}