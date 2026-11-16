/**
 * src/modules/rbac/rbac.mapper.ts
 *
 * Pure database-row → domain/API mapping.
 *
 * No SQL.
 * No authorization logic.
 * No business rules.
 */

import {
  RoleRow,
  Role,
  PermissionRow,
  Permission,
  RolePermissionRow,
  RolePermission,
  UserRoleRow,
  UserRole,
} from './rbac.types';

/* ============================================================
 * ROLE
 * ============================================================
 */

export function mapRoleRowToRole(
  row: RoleRow
): Role {
  return {
    id: row.id,

    organizationId:
      row.organization_id,

    code:
      row.code,

    name:
      row.name,

    description:
      row.description,

    isSystemRole:
      row.is_system_role,

    active:
      row.active,

    ...(row.assigned_user_count !== undefined
      ? { assignedUserCount: Number(row.assigned_user_count) }
      : {}),

    ...(row.permission_count !== undefined
      ? { permissionCount: Number(row.permission_count) }
      : {}),
  };
}

/* ============================================================
 * PERMISSION
 * ============================================================
 */

export function mapPermissionRowToPermission(
  row: PermissionRow
): Permission {
  return {
    id: row.id,

    code:
      row.code,

    name:
      row.name,

    module:
      row.module,

    description:
      row.description,
  };
}

/* ============================================================
 * ROLE → PERMISSION
 * ============================================================
 */

export function mapRolePermissionRowToRolePermission(
  row: RolePermissionRow
): RolePermission {
  return {
    roleId:
      row.role_id,

    permissionId:
      row.permission_id,
  };
}

/* ============================================================
 * USER → ROLE
 * ============================================================
 */

function mapDateTime(
  value: Date | null
): string | null {
  return value
    ? value.toISOString()
    : null;
}

export function mapUserRoleRowToUserRole(
  row: UserRoleRow
): UserRole {
  return {
    id:
      row.id,

    userId:
      row.user_id,

    roleId:
      row.role_id,

    facilityId:
      row.facility_id,

    departmentId:
      row.department_id,

    startsAt:
      mapDateTime(row.starts_at),

    endsAt:
      mapDateTime(row.ends_at),

    active:
      row.active,
  };
}
