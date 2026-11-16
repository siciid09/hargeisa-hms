/**
 * src/modules/rbac/rbac.service.ts
 *
 * Business logic for:
 * - Roles
 * - Permissions
 * - Role permissions
 * - User roles
 *
 * Phase 5E note:
 * Authorization enforcement itself is handled by:
 *
 *   src/modules/rbac/authorization.service.ts
 *
 * This service remains responsible for RBAC data/business rules.
 */

import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import type {
  AssignPermissionDTO,
  CreateRoleDTO,
  CreateUserRoleDTO,
  Permission,
  PermissionListResult,
  Role,
  RoleListResult,
  UpdateRoleDTO,
  UpdateRolePermissionsDTO,
  UpdateUserRoleDTO,
  UserRole,
} from './rbac.types';

import {
  assignPermissionSchema,
  createRoleSchema,
  createUserRoleSchema,
  permissionSearchSchema,
  roleSearchSchema,
  updateRolePermissionsSchema,
  updateRoleSchema,
  updateUserRoleSchema,
} from './rbac.validation';

import * as repository from './rbac.repository';

import {
  mapPermissionRowToPermission,
  mapRoleRowToRole,
  mapUserRoleRowToUserRole,
} from './rbac.mapper';

/**
 * PostgreSQL error shape used only for safely identifying
 * known database constraint violations.
 */
interface PostgreSQLError {
  code?: string;
  constraint?: string;
}

/**
 * Safely checks whether an unknown value looks like a
 * PostgreSQL error.
 */
function isPostgreSQLError(
  error: unknown
): error is PostgreSQLError {
  return (
    typeof error === 'object' &&
    error !== null &&
    ('code' in error ||
      'constraint' in error)
  );
}

/**
 * ============================================================
 * ROLES
 * ============================================================
 */

/**
 * Creates an organization-owned role.
 *
 * organizationId always comes from authenticated context.
 */
export async function createRoleService(
  organizationId: string,
  payload: unknown,
  actorAuthUserId: string
): Promise<Role> {
  const validation =
    createRoleSchema.safeParse(payload);

  if (!validation.success) {
    throw new ValidationError(
      'Invalid role data',
      validation.error.issues
    );
  }

  const data: CreateRoleDTO =
    validation.data;

  /**
   * Organization API endpoints must never create
   * global/system roles.
   */
  if (data.isSystemRole === true) {
    throw new ValidationError(
      'Organization role creation cannot create system roles.'
    );
  }

  try {
    const row =
      await repository.createRole(
        organizationId,
        data,
        actorAuthUserId
      );

    return mapRoleRowToRole(row);
  } catch (error: unknown) {
    /**
     * unique (organization_id, code)
     */
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Role code '${data.code}' is already in use.`
      );
    }

    throw error;
  }
}

/**
 * Gets a role visible to the authenticated organization.
 *
 * The repository handles:
 * - organization-owned roles
 * - global/system roles
 */
export async function getRoleService(
  organizationId: string,
  roleId: string
): Promise<Role> {
  const row =
    await repository.findRoleById(
      organizationId,
      roleId
    );

  if (!row) {
    throw new NotFoundError(
      `Role '${roleId}' was not found.`
    );
  }

  return mapRoleRowToRole(row);
}

/**
 * Searches roles visible to the authenticated organization.
 */
export async function searchRolesService(
  organizationId: string,
  queryParams: unknown
): Promise<RoleListResult> {
  const validation =
    roleSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid role search parameters',
      validation.error.issues
    );
  }

  const {
    q,
    active,
    page,
    limit,
  } = validation.data;

  const offset =
    (page - 1) * limit;

  const {
    rows,
    total,
  } =
    await repository.searchRoles(
      organizationId,
      q,
      active,
      limit,
      offset
    );

  return {
    data: rows.map(
      mapRoleRowToRole
    ),
    meta: {
      total,
      page,
      limit,
      totalPages:
        Math.ceil(total / limit),
    },
  };
}

/**
 * Updates an organization-owned role.
 *
 * System/global roles cannot be modified through this
 * organization-scoped service.
 */
export async function updateRoleService(
  organizationId: string,
  roleId: string,
  payload: unknown,
  actorAuthUserId: string
): Promise<Role> {
  const validation =
    updateRoleSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid role update data',
      validation.error.issues
    );
  }

  const existing =
    await repository.findRoleById(
      organizationId,
      roleId
    );

  if (!existing) {
    throw new NotFoundError(
      `Role '${roleId}' was not found.`
    );
  }

  /**
   * Global/system roles are read-only from an
   * organization role endpoint.
   */
  if (
    existing.organization_id === null ||
    existing.is_system_role
  ) {
    throw new ConflictError(
      'System roles cannot be modified from an organization role endpoint.'
    );
  }

  const data: UpdateRoleDTO =
    validation.data;

  /**
   * Never allow an organization-owned role to become
   * a system/global role.
   */
  if (data.isSystemRole === true) {
    throw new ValidationError(
      'An organization role cannot be converted into a system role.'
    );
  }

  try {
    const updated =
      await repository.updateRole(
        organizationId,
        roleId,
        data,
        actorAuthUserId
      );

    if (!updated) {
      throw new NotFoundError(
        `Role '${roleId}' was not found.`
      );
    }

    return mapRoleRowToRole(
      updated
    );
  } catch (error: unknown) {
    if (
      error instanceof NotFoundError
    ) {
      throw error;
    }

    if (
      error instanceof ConflictError
    ) {
      throw error;
    }

    if (error instanceof Error && error.message === 'LAST_ADMIN_ROLE') {
      throw new ConflictError('This change cannot be completed because it would leave the organization without an active administrator.');
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'Another role already uses this code in the organization.'
      );
    }

    throw error;
  }
}

/**
 * ============================================================
 * PERMISSIONS
 * ============================================================
 */

/** Tenant-facing services cannot mutate the deployment-managed global catalog. */
export async function createPermissionService(
  _payload: unknown
): Promise<Permission> {
  void _payload;
  throw new ForbiddenError(
    'The global permission catalog is deployment-managed.'
  );
}

/**
 * Gets a global permission.
 */
export async function getPermissionService(
  permissionId: string
): Promise<Permission> {
  const row =
    await repository.findPermissionById(
      permissionId
    );

  if (!row) {
    throw new NotFoundError(
      `Permission '${permissionId}' was not found.`
    );
  }

  return mapPermissionRowToPermission(
    row
  );
}

/**
 * Searches global permissions.
 */
export async function searchPermissionsService(
  queryParams: unknown
): Promise<PermissionListResult> {
  const validation =
    permissionSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid permission search parameters',
      validation.error.issues
    );
  }

  const {
    q,
    module,
    page,
    limit,
  } = validation.data;

  const offset =
    (page - 1) * limit;

  const {
    rows,
    total,
  } =
    await repository.searchPermissions(
      q,
      module,
      limit,
      offset
    );

  return {
    data: rows.map(
      mapPermissionRowToPermission
    ),
    meta: {
      total,
      page,
      limit,
      totalPages:
        Math.ceil(total / limit),
    },
  };
}

/** Tenant-facing services cannot mutate the deployment-managed global catalog. */
export async function updatePermissionService(
  _permissionId: string,
  _payload: unknown
): Promise<Permission> {
  void _permissionId;
  void _payload;
  throw new ForbiddenError(
    'The global permission catalog is deployment-managed.'
  );
}

/**
 * ============================================================
 * ROLE → PERMISSION
 * ============================================================
 */

/**
 * Assigns a permission to a role.
 */
export async function assignPermissionService(
  organizationId: string,
  roleId: string,
  payload: unknown,
  actorAuthUserId: string
): Promise<Permission> {
  const validation =
    assignPermissionSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid role permission data',
      validation.error.issues
    );
  }

  const data: AssignPermissionDTO =
    validation.data;

  try {
    const relation =
      await repository.assignPermissionToRole(
        organizationId,
        roleId,
        data,
        actorAuthUserId
      );

    const permission =
      await repository.findPermissionById(
        relation.permission_id
      );

    if (!permission) {
      throw new NotFoundError(
        `Permission '${relation.permission_id}' was not found.`
      );
    }

    return mapPermissionRowToPermission(
      permission
    );
  } catch (error: unknown) {
    if (error instanceof Error && error.message === 'GLOBAL_CATALOG_PERMISSION_FORBIDDEN') {
      throw new ForbiddenError(
        'Global catalog-management permissions cannot be assigned to organization roles.'
      );
    }

    if (
      error instanceof NotFoundError
    ) {
      throw error;
    }

    /**
     * The repository currently uses explicit internal
     * error codes for missing role/permission cases.
     */
    if (
      error instanceof Error &&
      error.message === 'ROLE_NOT_FOUND'
    ) {
      throw new NotFoundError(
        `Role '${roleId}' was not found.`
      );
    }

    if (error instanceof Error && error.message === 'SYSTEM_ROLE_READ_ONLY') {
      throw new ConflictError('System roles are read-only for an organization.');
    }

    if (
      error instanceof Error &&
      error.message === 'PERMISSION_NOT_FOUND'
    ) {
      throw new NotFoundError(
        `Permission '${data.permissionId}' was not found.`
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'This permission is already assigned to the role.'
      );
    }

    throw error;
  }
}

/** Replaces the complete permission set as one audited transaction. */
export async function updateRolePermissionsService(
  organizationId: string,
  roleId: string,
  payload: unknown,
  actorAuthUserId: string
): Promise<Permission[]> {
  const validation = updateRolePermissionsSchema.safeParse(payload);
  if (!validation.success) {
    throw new ValidationError('Invalid role permissions data', validation.error.issues);
  }
  const role = await repository.findRoleById(organizationId, roleId);
  if (!role) throw new NotFoundError(`Role '${roleId}' was not found.`);
  if (role.organization_id === null || role.is_system_role) {
    throw new ConflictError('System roles are read-only for an organization.');
  }
  const data: UpdateRolePermissionsDTO = validation.data;
  try {
    const rows = await repository.replaceRolePermissions(organizationId, roleId, data, actorAuthUserId);
    return rows.map(mapPermissionRowToPermission);
  } catch (error: unknown) {
    if (error instanceof Error && error.message === 'GLOBAL_CATALOG_PERMISSION_FORBIDDEN') {
      throw new ForbiddenError(
        'Global catalog-management permissions cannot be assigned to organization roles.'
      );
    }

    if (error instanceof Error && error.message === 'ROLE_NOT_FOUND') {
      throw new NotFoundError(`Role '${roleId}' was not found.`);
    }
    if (error instanceof Error && error.message === 'SYSTEM_ROLE_READ_ONLY') {
      throw new ConflictError('System roles are read-only for an organization.');
    }
    if (error instanceof Error && error.message === 'PERMISSION_NOT_FOUND') {
      throw new NotFoundError('One or more permissions were not found in the catalog.');
    }
    if (error instanceof Error && error.message === 'LAST_ADMIN_ACCESS') {
      throw new ConflictError('This change cannot be completed because it would leave the organization without an active administrator.');
    }
    throw error;
  }
}

/**
 * Returns all permissions attached to a role.
 */
export async function getRolePermissionsService(
  organizationId: string,
  roleId: string
): Promise<Permission[]> {
  /**
   * Verify role visibility before returning its permissions.
   */
  const role =
    await repository.findRoleById(
      organizationId,
      roleId
    );

  if (!role) {
    throw new NotFoundError(
      `Role '${roleId}' was not found.`
    );
  }

  const permissions =
    await repository.getRolePermissions(
      organizationId,
      roleId
    );

  return permissions.map(
    mapPermissionRowToPermission
  );
}

/**
 * Removes a permission from a role.
 */
export async function removePermissionService(
  organizationId: string,
  roleId: string,
  permissionId: string,
  actorAuthUserId: string
): Promise<void> {
  const role =
    await repository.findRoleById(
      organizationId,
      roleId
    );

  if (!role) {
    throw new NotFoundError(
      `Role '${roleId}' was not found.`
    );
  }

  if (role.organization_id === null || role.is_system_role) {
    throw new ConflictError('System roles are read-only for an organization.');
  }

  const removed =
    await repository.removePermissionFromRole(
      organizationId,
      roleId,
      permissionId,
      actorAuthUserId
    );

  if (!removed) {
    throw new NotFoundError(
      'The permission is not assigned to this role.'
    );
  }
}

/**
 * ============================================================
 * USER → ROLE
 * ============================================================
 */

/**
 * Gets role assignments for a user inside the organization.
 */
export async function getUserRolesService(
  organizationId: string,
  userId: string
): Promise<UserRole[]> {
  const rows =
    await repository.getUserRoles(
      organizationId,
      userId
    );

  return rows.map(
    mapUserRoleRowToUserRole
  );
}

/**
 * Creates a User → Role assignment.
 */
export async function createUserRoleService(
  organizationId: string,
  userId: string,
  payload: unknown,
  actorAuthUserId: string
): Promise<UserRole> {
  const validation =
    createUserRoleSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid user role assignment data',
      validation.error.issues
    );
  }

  const data: CreateUserRoleDTO =
    validation.data;

  try {
    const row =
      await repository.createUserRole(
        organizationId,
        userId,
        data,
        actorAuthUserId
      );

    return mapUserRoleRowToUserRole(
      row
    );
  } catch (error: unknown) {
    /**
     * Repository-level application codes.
     */
    if (
      error instanceof Error
    ) {
      switch (
        error.message
      ) {
        case 'USER_NOT_FOUND':
          throw new NotFoundError(
            `Application user '${userId}' was not found in this organization.`
          );

        case 'ROLE_NOT_FOUND':
          throw new NotFoundError(
            `Role '${data.roleId}' was not found.`
          );

        case 'FACILITY_NOT_FOUND':
          throw new NotFoundError(
            `Facility '${data.facilityId}' was not found.`
          );

        case 'DEPARTMENT_NOT_FOUND':
          throw new NotFoundError(
            `Department '${data.departmentId}' was not found.`
          );

        case 'USER_ROLE_ALREADY_EXISTS':
          throw new ConflictError(
            'This user already has this role assignment with the same scope.'
          );

        case 'LAST_ADMIN_ROLE':
          throw new ConflictError(
            'The organization must retain at least one active administrator.'
          );
      }
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'This user-role assignment already exists.'
      );
    }

    throw error;
  }
}

/**
 * Updates a User → Role assignment.
 */
export async function updateUserRoleService(
  organizationId: string,
  userId: string,
  userRoleId: string,
  payload: unknown,
  actorAuthUserId: string
): Promise<UserRole> {
  const validation =
    updateUserRoleSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid user role update data',
      validation.error.issues
    );
  }

  const data: UpdateUserRoleDTO =
    validation.data;

  const existing =
    await repository.findUserRole(
      organizationId,
      userId,
      userRoleId
    );

  if (!existing) {
    throw new NotFoundError(
      `User role assignment '${userRoleId}' was not found.`
    );
  }

  try {
    const updated =
      await repository.updateUserRole(
        organizationId,
        userId,
        userRoleId,
        data,
        actorAuthUserId
      );

    if (!updated) {
      throw new NotFoundError(
        `User role assignment '${userRoleId}' was not found.`
      );
    }

    return mapUserRoleRowToUserRole(
      updated
    );
  } catch (error: unknown) {
    if (
      error instanceof NotFoundError
    ) {
      throw error;
    }

    if (
      error instanceof Error
    ) {
      switch (
        error.message
      ) {
        case 'ROLE_NOT_FOUND':
          throw new NotFoundError(
            `Role '${data.roleId}' was not found.`
          );

        case 'FACILITY_NOT_FOUND':
          throw new NotFoundError(
            `Facility '${data.facilityId}' was not found.`
          );

        case 'DEPARTMENT_NOT_FOUND':
          throw new NotFoundError(
            `Department '${data.departmentId}' was not found.`
          );

        case 'LAST_ADMIN_ROLE':
          throw new ConflictError(
            'The organization must retain at least one active administrator.'
          );
      }
    }

    throw error;
  }
}

/**
 * Deletes a User → Role assignment.
 */
export async function deleteUserRoleService(
  organizationId: string,
  userId: string,
  userRoleId: string,
  actorAuthUserId: string
): Promise<void> {
  const existing =
    await repository.findUserRole(
      organizationId,
      userId,
      userRoleId
    );

  if (!existing) {
    throw new NotFoundError(
      `User role assignment '${userRoleId}' was not found.`
    );
  }

  let deleted: boolean;
  try {
    deleted = await repository.deleteUserRole(
      organizationId,
      userId,
      userRoleId,
      actorAuthUserId
    );
  } catch (error: unknown) {
    if (error instanceof Error && error.message === 'LAST_ADMIN_ROLE') {
      throw new ConflictError('The organization must retain at least one active administrator.');
    }
    throw error;
  }

  if (!deleted) {
    throw new NotFoundError(
      `User role assignment '${userRoleId}' was not found.`
    );
  }
}
