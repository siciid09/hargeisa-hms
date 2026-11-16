/**
 * src/modules/rbac/rbac.types.ts
 *
 * Types for Phase 5D:
 * - hms.roles
 * - hms.permissions
 * - hms.role_permissions
 * - hms.user_roles
 *
 * These types intentionally follow the existing database schema.
 */

/* ============================================================
 * DATABASE ROW TYPES
 * ============================================================
 */

/**
 * hms.roles
 */
export interface RoleRow {
  id: string;
  organization_id: string | null;
  code: string;
  name: string;
  description: string | null;
  is_system_role: boolean;
  active: boolean;
  assigned_user_count?: number;
  permission_count?: number;
}

/**
 * hms.permissions
 */
export interface PermissionRow {
  id: string;
  code: string;
  name: string;
  module: string;
  description: string | null;
}

/**
 * hms.role_permissions
 */
export interface RolePermissionRow {
  role_id: string;
  permission_id: string;
}

/**
 * hms.user_roles
 */
export interface UserRoleRow {
  id: string;
  user_id: string;
  role_id: string;
  facility_id: string | null;
  department_id: string | null;
  starts_at: Date | null;
  ends_at: Date | null;
  active: boolean;
}

/* ============================================================
 * DOMAIN TYPES
 * ============================================================
 */

/**
 * API/domain representation of a Role.
 */
export interface Role {
  id: string;
  organizationId: string | null;
  code: string;
  name: string;
  description: string | null;
  isSystemRole: boolean;
  active: boolean;
  assignedUserCount?: number;
  permissionCount?: number;
}

/**
 * API/domain representation of a Permission.
 */
export interface Permission {
  id: string;
  code: string;
  name: string;
  module: string;
  description: string | null;
}

/**
 * API/domain representation of a Role → Permission relation.
 */
export interface RolePermission {
  roleId: string;
  permissionId: string;
}

/**
 * API/domain representation of a User → Role assignment.
 */
export interface UserRole {
  id: string;
  userId: string;
  roleId: string;
  facilityId: string | null;
  departmentId: string | null;
  startsAt: string | null;
  endsAt: string | null;
  active: boolean;
}

/* ============================================================
 * CREATE / UPDATE DTOs
 * ============================================================
 */

/**
 * Create a role.
 *
 * organizationId is supplied by the authenticated organization
 * context in the service/repository and must NOT be trusted
 * from an arbitrary client body.
 */
export interface CreateRoleDTO {
  code: string;
  name: string;
  description?: string | null;
  isSystemRole?: boolean;
  active?: boolean;
}

/**
 * Update a role.
 *
 * organizationId is intentionally excluded.
 */
export type UpdateRoleDTO = Partial<CreateRoleDTO>;

/**
 * Create permission.
 *
 * Permissions are global in the current schema.
 */
export interface CreatePermissionDTO {
  code: string;
  name: string;
  module: string;
  description?: string | null;
}

/**
 * Update permission.
 *
 * The current phase does not require permission deletion.
 */
export type UpdatePermissionDTO = Partial<
  CreatePermissionDTO
>;

/**
 * Assign a permission to a role.
 */
export interface AssignPermissionDTO {
  permissionId: string;
}

/** Replace a role's complete permission set in one transaction. */
export interface UpdateRolePermissionsDTO {
  permissionIds: string[];
}

/**
 * Create a user-role assignment.
 *
 * facilityId and departmentId are optional because the
 * existing database allows role assignments to be scoped
 * to either/both or left unscoped.
 */
export interface CreateUserRoleDTO {
  roleId: string;
  facilityId?: string | null;
  departmentId?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  active?: boolean;
}

/**
 * Update a user-role assignment.
 */
export type UpdateUserRoleDTO =
  Partial<CreateUserRoleDTO>;

/* ============================================================
 * SEARCH / FILTER TYPES
 * ============================================================
 */

export interface RoleSearchParams {
  q?: string;
  active?: boolean;
  page?: number;
  limit?: number;
}

export interface PermissionSearchParams {
  q?: string;
  module?: string;
  page?: number;
  limit?: number;
}

/* ============================================================
 * PAGINATION
 * ============================================================
 */

export interface RoleListResult {
  data: Role[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface PermissionListResult {
  data: Permission[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

/* ============================================================
 * COMPOSITE TYPES
 * ============================================================
 */

/**
 * Useful when returning a role together with its permissions.
 */
export interface RoleWithPermissions extends Role {
  permissions: Permission[];
}

/**
 * Useful when returning a user role together with role details.
 */
export interface UserRoleWithRole extends UserRole {
  role: Role;
}

/**
 * Permission-check result used later by authorization code.
 */
export interface PermissionCheckResult {
  allowed: boolean;
  permissionCode: string;
}
