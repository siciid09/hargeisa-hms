/**
 * src/modules/rbac/rbac.repository.ts
 *
 * Database access layer for Phase 5D:
 * - hms.roles
 * - hms.permissions
 * - hms.role_permissions
 * - hms.user_roles
 *
 * Important tenant rules:
 * - Roles are organization-scoped unless organization_id is NULL
 *   for a system/global role.
 * - Permissions are global.
 * - User roles are tenant-scoped through Staff -> organization_id.
 * - Facility and department scope must belong to the same organization.
 */

import { query, transaction } from '@/lib/database';
import {
  arePermissionsAssignableToOrganizationRole,
  isPermissionAssignableToOrganizationRole,
} from './global-permission-policy';

import {
  AssignPermissionDTO,
  CreateRoleDTO,
  CreateUserRoleDTO,
  PermissionRow,
  RolePermissionRow,
  RoleRow,
  UpdateRoleDTO,
  UpdateRolePermissionsDTO,
  UpdateUserRoleDTO,
  UserRoleRow,
} from './rbac.types';

type SqlParam =
  | string
  | number
  | boolean
  | null
  | Record<string, unknown>
  | Date;

/* ============================================================
 * ROLE UPDATE COLUMN MAP
 * ============================================================
 */

const ROLE_COLUMN_MAP: Record<
  keyof UpdateRoleDTO,
  string
> = {
  code: 'code',
  name: 'name',
  description: 'description',
  isSystemRole: 'is_system_role',
  active: 'active',
};

/* ============================================================
 * USER ROLE UPDATE COLUMN MAP
 * ============================================================
 */

const USER_ROLE_COLUMN_MAP: Record<
  keyof UpdateUserRoleDTO,
  string
> = {
  roleId: 'role_id',
  facilityId: 'facility_id',
  departmentId: 'department_id',
  startsAt: 'starts_at',
  endsAt: 'ends_at',
  active: 'active',
};

/* ============================================================
 * ROLES
 * ============================================================
 */

/**
 * Creates an organization-owned role.
 *
 * organization_id is always injected by the service/repository
 * and never comes from the client body.
 */
export async function createRole(
  organizationId: string,
  data: CreateRoleDTO,
  actorAuthUserId: string
): Promise<RoleRow> {
  return transaction(async (client) => {
    const actor = await client.query<{ id: string }>(
      `SELECT u.id FROM hms.app_users u
       INNER JOIN hms.staff s ON s.user_id = u.id
       WHERE u.auth_user_id = $1 AND u.status = 'active' AND s.organization_id = $2
       LIMIT 1`,
      [actorAuthUserId, organizationId]
    );
    if (!actor.rows[0]) throw new Error('AUDIT_ACTOR_NOT_FOUND');

    const result = await client.query<RoleRow>(
      `INSERT INTO hms.roles (organization_id, code, name, description, is_system_role, active)
       VALUES ($1, $2, $3, $4, false, COALESCE($5, true))
       RETURNING id, organization_id, code, name, description, is_system_role, active`,
      [organizationId, data.code, data.name, data.description ?? null, data.active ?? true]
    );
    const role = result.rows[0];

    await client.query(
      `INSERT INTO hms.audit_logs (organization_id, user_id, action, entity_type, entity_id, new_values)
       VALUES ($1, $2, 'role.created', 'roles', $3, $4::jsonb)`,
      [organizationId, actor.rows[0].id, role.id, JSON.stringify({ code: role.code, name: role.name, description: role.description, active: role.active })]
    );
    return role;
  });
}

/**
 * Returns one role visible to an organization.
 *
 * System/global roles have organization_id = NULL and are visible
 * to all organizations.
 *
 * Organization roles are visible only to their own organization.
 */
export async function findRoleById(
  organizationId: string,
  roleId: string
): Promise<RoleRow | null> {
  const sql = `
    SELECT
      id,
      organization_id,
      code,
      name,
      description,
      is_system_role,
      active
    FROM hms.roles
    WHERE id = $1
      AND (
        organization_id = $2
        OR organization_id IS NULL
      )
    LIMIT 1;
  `;

  const result = await query<RoleRow>(
    sql,
    [roleId, organizationId]
  );

  return result.rows[0] ?? null;
}

/**
 * Searches roles visible to an organization.
 *
 * Includes:
 * - organization-owned roles
 * - global/system roles
 */
export async function searchRoles(
  organizationId: string,
  searchParam: string | undefined,
  active: boolean | undefined,
  limit: number,
  offset: number
): Promise<{
  rows: RoleRow[];
  total: number;
}> {
  let sql = `
    SELECT
      r.id,
      r.organization_id,
      r.code,
      r.name,
      r.description,
      r.is_system_role,
      r.active,
      (SELECT COUNT(DISTINCT u.id)::int
       FROM hms.user_roles ur
       INNER JOIN hms.app_users u ON u.id = ur.user_id
       INNER JOIN hms.staff s ON s.user_id = u.id
       WHERE ur.role_id = r.id
         AND s.organization_id = $1
         AND u.status = 'active'
         AND r.active = true
         AND ur.active = true
         AND (ur.starts_at IS NULL OR ur.starts_at <= now())
         AND (ur.ends_at IS NULL OR ur.ends_at >= now())
      ) AS assigned_user_count,
      (SELECT COUNT(DISTINCT rp.permission_id)::int
       FROM hms.role_permissions rp
       WHERE rp.role_id = r.id
      ) AS permission_count
    FROM hms.roles r
    WHERE (
      r.organization_id = $1
      OR r.organization_id IS NULL
    )
  `;

  let countSql = `
    SELECT COUNT(*)::bigint AS count
    FROM hms.roles r
    WHERE (
      r.organization_id = $1
      OR r.organization_id IS NULL
    )
  `;

  const values: SqlParam[] = [
    organizationId,
  ];

  let paramIndex = 2;

  if (searchParam) {
    const clause = `
      AND (
        r.code ILIKE $${paramIndex}
        OR r.name ILIKE $${paramIndex}
        OR r.description ILIKE $${paramIndex}
      )
    `;

    sql += clause;
    countSql += clause;

    values.push(
      `%${searchParam}%`
    );

    paramIndex++;
  }

  if (active !== undefined) {
    const clause = `
      AND r.active = $${paramIndex}
    `;

    sql += clause;
    countSql += clause;

    values.push(active);

    paramIndex++;
  }

  sql += `
    ORDER BY
      r.is_system_role DESC,
      r.name ASC
    LIMIT $${paramIndex}
    OFFSET $${paramIndex + 1}
  `;

  const [
    dataResult,
    countResult,
  ] = await Promise.all([
    query<RoleRow>(
      sql,
      [
        ...values,
        limit,
        offset,
      ]
    ),

    query<{ count: string }>(
      countSql,
      values
    ),
  ]);

  return {
    rows: dataResult.rows,
    total: Number(
      countResult.rows[0]?.count ?? 0
    ),
  };
}

/**
 * Updates only an organization-owned role.
 *
 * Global/system roles are intentionally not updated through
 * an organization-scoped endpoint.
 */
export async function updateRole(
  organizationId: string,
  roleId: string,
  data: UpdateRoleDTO,
  actorAuthUserId: string
): Promise<RoleRow | null> {
  const setClauses: string[] = [];
  const values: SqlParam[] = [];

  let paramIndex = 1;

  for (const [
    key,
    value,
  ] of Object.entries(data)) {
    if (value === undefined) {
      continue;
    }

    const dbColumn =
      ROLE_COLUMN_MAP[
        key as keyof UpdateRoleDTO
      ];

    if (!dbColumn) {
      continue;
    }

    setClauses.push(
      `${dbColumn} = $${paramIndex}`
    );

    values.push(value as SqlParam);

    paramIndex++;
  }

  if (setClauses.length === 0) {
    return findRoleById(
      organizationId,
      roleId
    );
  }

  values.push(
    roleId,
    organizationId
  );

  const sql = `
    UPDATE hms.roles
    SET
      ${setClauses.join(', ')}
    WHERE id = $${paramIndex}
      AND organization_id = $${paramIndex + 1}
    RETURNING
      id,
      organization_id,
      code,
      name,
      description,
      is_system_role,
      active;
  `;

  return transaction(async (client) => {
    const actor = await client.query<{ id: string }>(
      `SELECT u.id FROM hms.app_users u
       INNER JOIN hms.staff s ON s.user_id = u.id
       WHERE u.auth_user_id = $1 AND u.status = 'active' AND s.organization_id = $2
       LIMIT 1`,
      [actorAuthUserId, organizationId]
    );
    if (!actor.rows[0]) throw new Error('AUDIT_ACTOR_NOT_FOUND');

    const before = await client.query<RoleRow>(
      `SELECT id, organization_id, code, name, description, is_system_role, active
       FROM hms.roles WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
      [roleId, organizationId]
    );
    if (!before.rows[0]) return null;

    const currentRole = before.rows[0];
    const removesAdminRole = currentRole.code === 'admin'
      && currentRole.active
      && (data.active === false || (typeof data.code === 'string' && data.code !== 'admin'));
    if (removesAdminRole) {
      const existingAdmins = await client.query<{ count: number }>(
        `SELECT COUNT(DISTINCT u.id)::int AS count
         FROM hms.app_users u
         INNER JOIN hms.staff s ON s.user_id = u.id
         INNER JOIN hms.user_roles ur ON ur.user_id = u.id
         INNER JOIN hms.roles admin_role ON admin_role.id = ur.role_id
         WHERE s.organization_id = $1 AND u.status = 'active'
           AND ur.active = true AND (ur.starts_at IS NULL OR ur.starts_at <= now())
           AND (ur.ends_at IS NULL OR ur.ends_at >= now())
           AND admin_role.active = true AND admin_role.code = 'admin'
           AND (admin_role.organization_id = $1 OR admin_role.organization_id IS NULL)`,
        [organizationId]
      );
      if (Number(existingAdmins.rows[0]?.count ?? 0) > 0) {
        const remainingAdmins = await client.query<{ count: number }>(
          `SELECT COUNT(DISTINCT u.id)::int AS count
           FROM hms.app_users u
           INNER JOIN hms.staff s ON s.user_id = u.id
           INNER JOIN hms.user_roles ur ON ur.user_id = u.id
           INNER JOIN hms.roles admin_role ON admin_role.id = ur.role_id
           WHERE s.organization_id = $1 AND u.status = 'active'
             AND ur.active = true AND (ur.starts_at IS NULL OR ur.starts_at <= now())
             AND (ur.ends_at IS NULL OR ur.ends_at >= now())
             AND admin_role.active = true AND admin_role.code = 'admin' AND admin_role.id <> $2
             AND (admin_role.organization_id = $1 OR admin_role.organization_id IS NULL)`,
          [organizationId, roleId]
        );
        if (Number(remainingAdmins.rows[0]?.count ?? 0) === 0) throw new Error('LAST_ADMIN_ROLE');
      }
    }

    const result = await client.query<RoleRow>(sql, values);
    const updated = result.rows[0];
    if (!updated) return null;
    await client.query(
      `INSERT INTO hms.audit_logs (organization_id, user_id, action, entity_type, entity_id, old_values, new_values)
       VALUES ($1, $2, 'role.updated', 'roles', $3, $4::jsonb, $5::jsonb)`,
      [organizationId, actor.rows[0].id, updated.id,
        JSON.stringify({ code: before.rows[0].code, name: before.rows[0].name, description: before.rows[0].description, active: before.rows[0].active }),
        JSON.stringify({ code: updated.code, name: updated.name, description: updated.description, active: updated.active })]
    );
    return updated;
  });
}

/* ============================================================
 * PERMISSIONS
 * ============================================================
 */

/**
 * Returns a permission by ID.
 */
export async function findPermissionById(
  permissionId: string
): Promise<PermissionRow | null> {
  const sql = `
    SELECT
      id,
      code,
      name,
      module,
      description
    FROM hms.permissions
    WHERE id = $1
    LIMIT 1;
  `;

  const result =
    await query<PermissionRow>(
      sql,
      [permissionId]
    );

  return result.rows[0] ?? null;
}

/**
 * Searches global permissions.
 */
export async function searchPermissions(
  searchParam: string | undefined,
  module: string | undefined,
  limit: number,
  offset: number
): Promise<{
  rows: PermissionRow[];
  total: number;
}> {
  let sql = `
    SELECT
      id,
      code,
      name,
      module,
      description
    FROM hms.permissions
    WHERE 1 = 1
  `;

  let countSql = `
    SELECT COUNT(*)::bigint AS count
    FROM hms.permissions
    WHERE 1 = 1
  `;

  const values: SqlParam[] = [];

  let paramIndex = 1;

  if (searchParam) {
    const clause = `
      AND (
        code ILIKE $${paramIndex}
        OR name ILIKE $${paramIndex}
        OR description ILIKE $${paramIndex}
      )
    `;

    sql += clause;
    countSql += clause;

    values.push(
      `%${searchParam}%`
    );

    paramIndex++;
  }

  if (module) {
    const clause = `
      AND module = $${paramIndex}
    `;

    sql += clause;
    countSql += clause;

    values.push(module);

    paramIndex++;
  }

  sql += `
    ORDER BY module ASC, name ASC
    LIMIT $${paramIndex}
    OFFSET $${paramIndex + 1}
  `;

  const [
    dataResult,
    countResult,
  ] = await Promise.all([
    query<PermissionRow>(
      sql,
      [
        ...values,
        limit,
        offset,
      ]
    ),

    query<{ count: string }>(
      countSql,
      values
    ),
  ]);

  return {
    rows: dataResult.rows,
    total: Number(
      countResult.rows[0]?.count ?? 0
    ),
  };
}

/* ============================================================
 * ROLE ↔ PERMISSION
 * ============================================================
 */

/**
 * Verifies that a role is visible to the organization.
 */
async function roleExistsForOrganization(
  organizationId: string,
  roleId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.roles
    WHERE id = $1
      AND (
        organization_id = $2
        OR organization_id IS NULL
      )
    LIMIT 1;
  `;

  const result = await query<{
    "?column?": number;
  }>(
    sql,
    [roleId, organizationId]
  );

  return result.rows.length > 0;
}

/**
 * Assigns a global permission to a role visible to
 * the authenticated organization.
 */
export async function assignPermissionToRole(
  organizationId: string,
  roleId: string,
  data: AssignPermissionDTO,
  actorAuthUserId: string
): Promise<RolePermissionRow> {
  return transaction(async (client) => {
    const roleResult = await client.query<RoleRow>(
      `SELECT id, organization_id, code, name, description, is_system_role, active
       FROM hms.roles WHERE id = $1 AND (organization_id = $2 OR organization_id IS NULL) FOR UPDATE`,
      [roleId, organizationId]
    );
    const role = roleResult.rows[0];
    if (!role) throw new Error('ROLE_NOT_FOUND');
    if (role.organization_id === null || role.is_system_role) throw new Error('SYSTEM_ROLE_READ_ONLY');

    const permission = await client.query<PermissionRow>(
      `SELECT id, code, name, module, description FROM hms.permissions WHERE id = $1 FOR SHARE`,
      [data.permissionId]
    );
    if (!permission.rows[0]) throw new Error('PERMISSION_NOT_FOUND');
    if (!isPermissionAssignableToOrganizationRole(permission.rows[0].code)) {
      throw new Error('GLOBAL_CATALOG_PERMISSION_FORBIDDEN');
    }

    const actor = await client.query<{ id: string }>(
      `SELECT u.id FROM hms.app_users u INNER JOIN hms.staff s ON s.user_id = u.id
       WHERE u.auth_user_id = $1 AND u.status = 'active' AND s.organization_id = $2 LIMIT 1`,
      [actorAuthUserId, organizationId]
    );
    if (!actor.rows[0]) throw new Error('AUDIT_ACTOR_NOT_FOUND');

    const exists = await client.query<RolePermissionRow>(
      `SELECT role_id, permission_id FROM hms.role_permissions WHERE role_id = $1 AND permission_id = $2 LIMIT 1`,
      [roleId, data.permissionId]
    );
    if (exists.rows[0]) return exists.rows[0];

    const result = await client.query<RolePermissionRow>(
      `INSERT INTO hms.role_permissions (role_id, permission_id) VALUES ($1, $2) RETURNING role_id, permission_id`,
      [roleId, data.permissionId]
    );
    await client.query(
      `INSERT INTO hms.audit_logs (organization_id, user_id, action, entity_type, entity_id, new_values)
       VALUES ($1, $2, 'role.permission.assigned', 'roles', $3, $4::jsonb)`,
      [organizationId, actor.rows[0].id, roleId, JSON.stringify({ permissionCode: permission.rows[0].code })]
    );
    return result.rows[0];
  });
}

/**
 * Lists permissions assigned to a role.
 */
export async function getRolePermissions(
  organizationId: string,
  roleId: string
): Promise<PermissionRow[]> {
  const roleExists =
    await roleExistsForOrganization(
      organizationId,
      roleId
    );

  if (!roleExists) {
    return [];
  }

  const sql = `
    SELECT
      DISTINCT p.id,
      p.code,
      p.name,
      p.module,
      p.description
    FROM hms.permissions p
    INNER JOIN hms.role_permissions rp
      ON rp.permission_id = p.id
    WHERE rp.role_id = $1
    ORDER BY
      p.module ASC,
      p.name ASC,
      p.code ASC;
  `;

  const result =
    await query<PermissionRow>(
      sql,
      [roleId]
    );

  return result.rows;
}

/**
 * Replaces a role's complete permission set atomically. The role row lock
 * serializes concurrent permission edits without depending on an optional
 * unique constraint on role_permissions.
 */
export async function replaceRolePermissions(
  organizationId: string,
  roleId: string,
  data: UpdateRolePermissionsDTO,
  actorAuthUserId: string
): Promise<PermissionRow[]> {
  return transaction(async (client) => {
    const roleResult = await client.query<RoleRow>(
      `SELECT id, organization_id, code, name, description, is_system_role, active
       FROM hms.roles
       WHERE id = $1 AND (organization_id = $2 OR organization_id IS NULL)
       FOR UPDATE`,
      [roleId, organizationId]
    );
    const role = roleResult.rows[0];
    if (!role) throw new Error('ROLE_NOT_FOUND');
    if (role.organization_id === null || role.is_system_role) throw new Error('SYSTEM_ROLE_READ_ONLY');

    const catalog = await client.query<{ id: string; code: string }>(
      `SELECT id, code FROM hms.permissions WHERE id = ANY($1::uuid[]) FOR SHARE`,
      [data.permissionIds]
    );
    if (catalog.rows.length !== data.permissionIds.length) {
      throw new Error('PERMISSION_NOT_FOUND');
    }
    if (!arePermissionsAssignableToOrganizationRole(catalog.rows.map((row) => row.code))) {
      throw new Error('GLOBAL_CATALOG_PERMISSION_FORBIDDEN');
    }

    const oldResult = await client.query<{ id: string; code: string }>(
      `SELECT p.id, p.code
       FROM hms.role_permissions rp
       INNER JOIN hms.permissions p ON p.id = rp.permission_id
       WHERE rp.role_id = $1
       ORDER BY p.code, p.id`,
      [roleId]
    );
    const actorResult = await client.query<{ id: string }>(
      `SELECT u.id FROM hms.app_users u
       INNER JOIN hms.staff s ON s.user_id = u.id
       WHERE u.auth_user_id = $1 AND u.status = 'active' AND s.organization_id = $2
       LIMIT 1`,
      [actorAuthUserId, organizationId]
    );
    if (!actorResult.rows[0]) throw new Error('AUDIT_ACTOR_NOT_FOUND');

    const oldIds = oldResult.rows.map((row) => row.id).sort();
    const desiredIds = [...data.permissionIds].sort();
    const unchanged = oldIds.length === desiredIds.length && oldIds.every((id, index) => id === desiredIds[index]);
    if (!unchanged) {
      const criticalAdminPermissionCodes = [
        'roles.read',
        'roles.permission.read',
        'roles.permission.manage',
        'users.read',
        'users.role.read',
        'users.role.manage',
      ];
      let activeAdminsBefore = 0;
      if (role.code === 'admin' && role.active) {
        const activeAdmins = await client.query<{ count: number }>(
          `SELECT COUNT(DISTINCT u.id)::int AS count
           FROM hms.app_users u
           INNER JOIN hms.staff s ON s.user_id = u.id
           INNER JOIN hms.user_roles ur ON ur.user_id = u.id
           INNER JOIN hms.roles admin_role ON admin_role.id = ur.role_id
           INNER JOIN hms.role_permissions admin_rp ON admin_rp.role_id = admin_role.id
           INNER JOIN hms.permissions admin_permission ON admin_permission.id = admin_rp.permission_id
           WHERE s.organization_id = $1 AND u.status = 'active'
             AND ur.active = true AND (ur.starts_at IS NULL OR ur.starts_at <= now())
             AND (ur.ends_at IS NULL OR ur.ends_at >= now())
             AND admin_role.active = true AND admin_role.code = 'admin'
             AND (admin_role.organization_id = $1 OR admin_role.organization_id IS NULL)
           GROUP BY u.id
           HAVING COUNT(DISTINCT admin_permission.code) FILTER (WHERE admin_permission.code = ANY($2::text[])) = cardinality($2::text[])`,
          [organizationId, criticalAdminPermissionCodes]
        );
        activeAdminsBefore = activeAdmins.rows.length;
      }

      await client.query('DELETE FROM hms.role_permissions WHERE role_id = $1', [roleId]);
      if (data.permissionIds.length > 0) {
        await client.query(
          `INSERT INTO hms.role_permissions (role_id, permission_id)
           SELECT $1, p.id
           FROM hms.permissions p
           WHERE p.id = ANY($2::uuid[])
           ORDER BY p.id`,
          [roleId, data.permissionIds]
        );
      }

      if (role.code === 'admin' && role.active && activeAdminsBefore > 0) {
        const activeAdminsAfter = await client.query<{ count: number }>(
          `SELECT COUNT(DISTINCT u.id)::int AS count
           FROM hms.app_users u
           INNER JOIN hms.staff s ON s.user_id = u.id
           INNER JOIN hms.user_roles ur ON ur.user_id = u.id
           INNER JOIN hms.roles admin_role ON admin_role.id = ur.role_id
           INNER JOIN hms.role_permissions admin_rp ON admin_rp.role_id = admin_role.id
           INNER JOIN hms.permissions admin_permission ON admin_permission.id = admin_rp.permission_id
           WHERE s.organization_id = $1 AND u.status = 'active'
             AND ur.active = true AND (ur.starts_at IS NULL OR ur.starts_at <= now())
             AND (ur.ends_at IS NULL OR ur.ends_at >= now())
             AND admin_role.active = true AND admin_role.code = 'admin'
             AND (admin_role.organization_id = $1 OR admin_role.organization_id IS NULL)
           GROUP BY u.id
           HAVING COUNT(DISTINCT admin_permission.code) FILTER (WHERE admin_permission.code = ANY($2::text[])) = cardinality($2::text[])`,
          [organizationId, criticalAdminPermissionCodes]
        );
        if (activeAdminsAfter.rows.length === 0) throw new Error('LAST_ADMIN_ACCESS');
      }

      await client.query(
        `INSERT INTO hms.audit_logs (organization_id, user_id, action, entity_type, entity_id, old_values, new_values)
         VALUES ($1, $2, 'role.permissions.updated', 'roles', $3, $4::jsonb, $5::jsonb)`,
        [organizationId, actorResult.rows[0].id, roleId,
          JSON.stringify({ permissionCodes: oldResult.rows.map((row) => row.code) }),
          JSON.stringify({ permissionCodes: data.permissionIds.length ? (await client.query<{ code: string }>(
            `SELECT code FROM hms.permissions WHERE id = ANY($1::uuid[]) ORDER BY code`, [data.permissionIds]
          )).rows.map((row) => row.code) : [] })]
      );
    }

    const final = await client.query<PermissionRow>(
      `SELECT DISTINCT p.id, p.code, p.name, p.module, p.description
       FROM hms.permissions p
       INNER JOIN hms.role_permissions rp ON rp.permission_id = p.id
       WHERE rp.role_id = $1
       ORDER BY p.module, p.name, p.code`,
      [roleId]
    );
    return final.rows;
  });
}

/**
 * Removes a permission from a role.
 */
export async function removePermissionFromRole(
  organizationId: string,
  roleId: string,
  permissionId: string,
  actorAuthUserId: string
): Promise<boolean> {
  return transaction(async (client) => {
    const roleResult = await client.query<RoleRow>(
      `SELECT id, organization_id, code, name, description, is_system_role, active
       FROM hms.roles WHERE id = $1 AND (organization_id = $2 OR organization_id IS NULL) FOR UPDATE`,
      [roleId, organizationId]
    );
    const role = roleResult.rows[0];
    if (!role) return false;
    if (role.organization_id === null || role.is_system_role) throw new Error('SYSTEM_ROLE_READ_ONLY');
    const permission = await client.query<{ code: string }>(
      `SELECT p.code FROM hms.permissions p INNER JOIN hms.role_permissions rp ON rp.permission_id = p.id
       WHERE rp.role_id = $1 AND rp.permission_id = $2 LIMIT 1`,
      [roleId, permissionId]
    );
    if (!permission.rows[0]) return false;
    const actor = await client.query<{ id: string }>(
      `SELECT u.id FROM hms.app_users u INNER JOIN hms.staff s ON s.user_id = u.id
       WHERE u.auth_user_id = $1 AND u.status = 'active' AND s.organization_id = $2 LIMIT 1`,
      [actorAuthUserId, organizationId]
    );
    if (!actor.rows[0]) throw new Error('AUDIT_ACTOR_NOT_FOUND');

    const deleted = await client.query<{ role_id: string }>(
      `DELETE FROM hms.role_permissions WHERE role_id = $1 AND permission_id = $2 RETURNING role_id`,
      [roleId, permissionId]
    );
    if (!deleted.rows.length) return false;
    await client.query(
      `INSERT INTO hms.audit_logs (organization_id, user_id, action, entity_type, entity_id, old_values)
       VALUES ($1, $2, 'role.permission.removed', 'roles', $3, $4::jsonb)`,
      [organizationId, actor.rows[0].id, roleId, JSON.stringify({ permissionCode: permission.rows[0].code })]
    );
    return true;
  });
}

/* ============================================================
 * USER ↔ ROLE
 * ============================================================
 */

/**
 * Returns whether an application user is linked to Staff
 * belonging to the authenticated organization.
 */
async function userBelongsToOrganization(
  organizationId: string,
  userId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.staff
    WHERE user_id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result = await query<{
    "?column?": number;
  }>(
    sql,
    [
      userId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * Verifies that a role may be assigned inside the organization.
 *
 * Global/system roles are allowed.
 * Organization-owned roles must belong to the same organization.
 */
async function roleCanBeAssignedToOrganization(
  organizationId: string,
  roleId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.roles
    WHERE id = $1
      AND (
        organization_id = $2
        OR organization_id IS NULL
      )
    LIMIT 1;
  `;

  const result = await query<{
    "?column?": number;
  }>(
    sql,
    [
      roleId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * Verifies facility belongs to organization.
 */
async function facilityBelongsToOrganization(
  organizationId: string,
  facilityId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.facilities
    WHERE id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result = await query<{
    "?column?": number;
  }>(
    sql,
    [
      facilityId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * Verifies department belongs to organization through
 * its facility.
 */
async function departmentBelongsToOrganization(
  organizationId: string,
  departmentId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.departments d
    INNER JOIN hms.facilities f
      ON f.id = d.facility_id
    WHERE d.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result = await query<{
    "?column?": number;
  }>(
    sql,
    [
      departmentId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * Gets user-role assignments visible to an organization.
 */
export async function getUserRoles(
  organizationId: string,
  userId: string
): Promise<UserRoleRow[]> {
  const userBelongs =
    await userBelongsToOrganization(
      organizationId,
      userId
    );

  if (!userBelongs) {
    return [];
  }

  const sql = `
    SELECT
      ur.id,
      ur.user_id,
      ur.role_id,
      ur.facility_id,
      ur.department_id,
      ur.starts_at,
      ur.ends_at,
      ur.active
    FROM hms.user_roles ur
    INNER JOIN hms.roles r
      ON r.id = ur.role_id
    WHERE ur.user_id = $1
      AND (
        r.organization_id = $2
        OR r.organization_id IS NULL
      )
    ORDER BY
      ur.active DESC,
      ur.id;
  `;

  const result =
    await query<UserRoleRow>(
      sql,
      [
        userId,
        organizationId,
      ]
    );

  return result.rows;
}

/**
 * Gets one user-role assignment.
 */
export async function findUserRole(
  organizationId: string,
  userId: string,
  userRoleId: string
): Promise<UserRoleRow | null> {
  const sql = `
    SELECT
      ur.id,
      ur.user_id,
      ur.role_id,
      ur.facility_id,
      ur.department_id,
      ur.starts_at,
      ur.ends_at,
      ur.active
    FROM hms.user_roles ur
    INNER JOIN hms.staff s
      ON s.user_id = ur.user_id
    INNER JOIN hms.roles r
      ON r.id = ur.role_id
    WHERE ur.id = $1
      AND ur.user_id = $2
      AND s.organization_id = $3
      AND (
        r.organization_id = $3
        OR r.organization_id IS NULL
      )
    LIMIT 1;
  `;

  const result =
    await query<UserRoleRow>(
      sql,
      [
        userRoleId,
        userId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * Creates a User → Role assignment.
 */
export async function createUserRole(
  organizationId: string,
  userId: string,
  data: CreateUserRoleDTO,
  actorAuthUserId: string
): Promise<UserRoleRow> {
  return transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [organizationId, 'user-role-admin']);
    const userResult = await client.query('SELECT u.id FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id WHERE u.id=$1 AND s.organization_id=$2 LIMIT 1', [userId, organizationId]);
    if (!userResult.rows[0]) throw new Error('USER_NOT_FOUND');
    const roleResult = await client.query('SELECT id FROM hms.roles WHERE id=$1 AND (organization_id=$2 OR organization_id IS NULL) LIMIT 1', [data.roleId, organizationId]);
    if (!roleResult.rows[0]) throw new Error('ROLE_NOT_FOUND');
    if (data.facilityId) {
      const facilityResult = await client.query('SELECT id FROM hms.facilities WHERE id=$1 AND organization_id=$2 LIMIT 1', [data.facilityId, organizationId]);
      if (!facilityResult.rows[0]) throw new Error('FACILITY_NOT_FOUND');
    }
    if (data.departmentId) {
      const departmentResult = await client.query('SELECT d.id FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id WHERE d.id=$1 AND f.organization_id=$2 LIMIT 1', [data.departmentId, organizationId]);
      if (!departmentResult.rows[0]) throw new Error('DEPARTMENT_NOT_FOUND');
    }
    const duplicate = await client.query(
      'SELECT id FROM hms.user_roles WHERE user_id=$1 AND role_id=$2 AND facility_id IS NOT DISTINCT FROM $3 AND department_id IS NOT DISTINCT FROM $4 LIMIT 1',
      [userId, data.roleId, data.facilityId ?? null, data.departmentId ?? null]
    );
    if (duplicate.rows[0]) throw new Error('USER_ROLE_ALREADY_EXISTS');
    const inserted = await client.query<UserRoleRow>(
      `INSERT INTO hms.user_roles (user_id,role_id,facility_id,department_id,starts_at,ends_at,active)
       VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7,true))
       RETURNING id,user_id,role_id,facility_id,department_id,starts_at,ends_at,active`,
      [userId, data.roleId, data.facilityId ?? null, data.departmentId ?? null, data.startsAt ?? null, data.endsAt ?? null, data.active ?? true]
    );
    const actor = await client.query<{ id: string }>(
      'SELECT u.id FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id WHERE u.auth_user_id=$1 AND u.status=\'active\' AND s.organization_id=$2 LIMIT 1',
      [actorAuthUserId, organizationId]
    );
    if (!actor.rows[0]) throw new Error('AUDIT_ACTOR_NOT_FOUND');
    await client.query(
      `INSERT INTO hms.audit_logs (organization_id,user_id,action,entity_type,entity_id,new_values)
       VALUES ($1,$2,'user.role.assigned','user_roles',$3,$4::jsonb)`,
      [organizationId, actor.rows[0].id, inserted.rows[0].id, JSON.stringify({ userId, roleId: data.roleId, facilityId: data.facilityId ?? null, departmentId: data.departmentId ?? null })]
    );
    return inserted.rows[0];
  });
}

/**
 * Updates one user-role assignment.
 */
export async function updateUserRole(
  organizationId: string,
  userId: string,
  userRoleId: string,
  data: UpdateUserRoleDTO,
  actorAuthUserId: string
): Promise<UserRoleRow | null> {
  return transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [organizationId, 'user-role-admin']);
    const currentResult = await client.query<UserRoleRow & { role_code: string; role_active: boolean; user_status: string }>(
      `SELECT ur.id,ur.user_id,ur.role_id,ur.facility_id,ur.department_id,ur.starts_at,ur.ends_at,ur.active,
              r.code AS role_code,r.active AS role_active,u.status AS user_status
       FROM hms.user_roles ur JOIN hms.staff s ON s.user_id=ur.user_id JOIN hms.roles r ON r.id=ur.role_id
       JOIN hms.app_users u ON u.id=ur.user_id
       WHERE ur.id=$1 AND ur.user_id=$2 AND s.organization_id=$3
         AND (r.organization_id=$3 OR r.organization_id IS NULL)
       FOR UPDATE OF ur`,
      [userRoleId, userId, organizationId]
    );
    const existing = currentResult.rows[0];
    if (!existing) return null;

    if (data.roleId) {
      const roleAllowed = await roleCanBeAssignedToOrganization(organizationId, data.roleId);
      if (!roleAllowed) throw new Error('ROLE_NOT_FOUND');
    }
    if (data.facilityId && !await facilityBelongsToOrganization(organizationId, data.facilityId)) {
      throw new Error('FACILITY_NOT_FOUND');
    }
    if (data.departmentId && !await departmentBelongsToOrganization(organizationId, data.departmentId)) {
      throw new Error('DEPARTMENT_NOT_FOUND');
    }

    const setClauses: string[] = [];
    const values: SqlParam[] = [];
    let paramIndex = 1;
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) continue;
      const dbColumn = USER_ROLE_COLUMN_MAP[key as keyof UpdateUserRoleDTO];
      if (!dbColumn) continue;
      setClauses.push(`${dbColumn} = $${paramIndex}`);
      values.push(value as SqlParam);
      paramIndex++;
    }
    if (setClauses.length === 0) return existing;

    values.push(userRoleId, userId, organizationId);
    const updatedResult = await client.query<UserRoleRow>(
      `UPDATE hms.user_roles ur SET ${setClauses.join(', ')}
       WHERE ur.id=$${paramIndex} AND ur.user_id=$${paramIndex + 1}
         AND EXISTS (SELECT 1 FROM hms.staff s WHERE s.user_id=ur.user_id AND s.organization_id=$${paramIndex + 2})
       RETURNING ur.id,ur.user_id,ur.role_id,ur.facility_id,ur.department_id,ur.starts_at,ur.ends_at,ur.active`,
      values
    );
    const updated = updatedResult.rows[0];
    if (!updated) return null;

    const existingIsCurrentAdmin = existing.role_code === 'admin' && existing.role_active && existing.user_status === 'active'
      && existing.active && (!existing.starts_at || existing.starts_at <= new Date())
      && (!existing.ends_at || existing.ends_at >= new Date());
    if (existingIsCurrentAdmin || data.roleId) {
      const resultingRole = await client.query<{ code: string }>('SELECT code FROM hms.roles WHERE id=$1 AND (organization_id=$2 OR organization_id IS NULL)', [updated.role_id, organizationId]);
      if (existingIsCurrentAdmin || resultingRole.rows[0]?.code === 'admin') {
        const remainingAdmins = await client.query<{ count: number }>(
          `SELECT COUNT(DISTINCT u.id)::int AS count FROM hms.app_users u
           JOIN hms.staff s ON s.user_id=u.id JOIN hms.user_roles ur ON ur.user_id=u.id JOIN hms.roles r ON r.id=ur.role_id
           WHERE s.organization_id=$1 AND u.status='active' AND ur.active=true AND r.active=true AND r.code='admin'
             AND (r.organization_id=$1 OR r.organization_id IS NULL)
             AND (ur.starts_at IS NULL OR ur.starts_at<=now()) AND (ur.ends_at IS NULL OR ur.ends_at>=now())`,
          [organizationId]
        );
        if (Number(remainingAdmins.rows[0]?.count ?? 0) < 1) throw new Error('LAST_ADMIN_ROLE');
      }
    }

    const actor = await client.query<{ id: string }>(
      `SELECT u.id FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id
       WHERE u.auth_user_id=$1 AND u.status='active' AND s.organization_id=$2 LIMIT 1`,
      [actorAuthUserId, organizationId]
    );
    if (!actor.rows[0]) throw new Error('AUDIT_ACTOR_NOT_FOUND');
    await client.query(
      `INSERT INTO hms.audit_logs (organization_id,user_id,action,entity_type,entity_id,old_values,new_values)
       VALUES ($1,$2,'user.role.updated','user_roles',$3,$4::jsonb,$5::jsonb)`,
      [organizationId, actor.rows[0].id, updated.id, JSON.stringify({ roleId: existing.role_id, active: existing.active }), JSON.stringify({ roleId: updated.role_id, active: updated.active })]
    );
    return updated;
  });
}

/**
 * Deletes one user-role assignment.
 */
export async function deleteUserRole(
  organizationId: string,
  userId: string,
  userRoleId: string,
  actorAuthUserId: string
): Promise<boolean> {
  return transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [organizationId, 'user-role-admin']);
    const assignment = await client.query<{
      id: string; role_id: string; code: string; active: boolean; role_active: boolean; user_status: string;
      starts_at: Date | null; ends_at: Date | null;
    }>(
      `SELECT ur.id,ur.role_id,r.code,ur.active,r.active AS role_active,u.status AS user_status,ur.starts_at,ur.ends_at
       FROM hms.user_roles ur
       JOIN hms.staff s ON s.user_id=ur.user_id
       JOIN hms.roles r ON r.id=ur.role_id
       JOIN hms.app_users u ON u.id=ur.user_id
       WHERE ur.id=$1 AND ur.user_id=$2 AND s.organization_id=$3
         AND (r.organization_id=$3 OR r.organization_id IS NULL)
       FOR UPDATE OF ur`,
      [userRoleId, userId, organizationId]
    );
    const current = assignment.rows[0];
    if (!current) return false;

    const isCurrentAdmin = current.code === 'admin' && current.active && current.role_active && current.user_status === 'active'
      && (!current.starts_at || current.starts_at <= new Date())
      && (!current.ends_at || current.ends_at >= new Date());
    if (isCurrentAdmin) {
      const [otherAdminAssignment, orgAdminCount] = await Promise.all([
        client.query(
          `SELECT 1 FROM hms.user_roles ur JOIN hms.roles r ON r.id=ur.role_id
           WHERE ur.user_id=$1 AND ur.id<>$2 AND ur.active=true AND r.active=true AND r.code='admin'
             AND (r.organization_id=$3 OR r.organization_id IS NULL)
             AND (ur.starts_at IS NULL OR ur.starts_at<=now())
             AND (ur.ends_at IS NULL OR ur.ends_at>=now()) LIMIT 1`,
          [userId, userRoleId, organizationId]
        ),
        client.query(
          `SELECT COUNT(DISTINCT u.id)::int AS count
           FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id
           JOIN hms.user_roles ur ON ur.user_id=u.id JOIN hms.roles r ON r.id=ur.role_id
           WHERE s.organization_id=$1 AND u.status='active' AND ur.active=true AND r.active=true AND r.code='admin'
             AND (r.organization_id=$1 OR r.organization_id IS NULL)
             AND (ur.starts_at IS NULL OR ur.starts_at<=now())
             AND (ur.ends_at IS NULL OR ur.ends_at>=now())`,
          [organizationId]
        ),
      ]);
      if (!otherAdminAssignment.rows[0] && Number(orgAdminCount.rows[0]?.count ?? 0) <= 1) {
        throw new Error('LAST_ADMIN_ROLE');
      }
    }

    const actor = await client.query<{ id: string }>(
      `SELECT u.id FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id
       WHERE u.auth_user_id=$1 AND u.status='active' AND s.organization_id=$2 LIMIT 1`,
      [actorAuthUserId, organizationId]
    );
    if (!actor.rows[0]) throw new Error('AUDIT_ACTOR_NOT_FOUND');
    await client.query(
      `INSERT INTO hms.audit_logs (organization_id,user_id,action,entity_type,entity_id,old_values)
       VALUES ($1,$2,'user.role.removed','user_roles',$3,$4::jsonb)`,
      [organizationId, actor.rows[0].id, current.id, JSON.stringify({ userId, roleId: current.role_id })]
    );
    const deleted = await client.query(
      `DELETE FROM hms.user_roles ur WHERE ur.id=$1 AND ur.user_id=$2
       AND EXISTS (SELECT 1 FROM hms.staff s WHERE s.user_id=ur.user_id AND s.organization_id=$3)
       RETURNING ur.id`,
      [userRoleId, userId, organizationId]
    );
    return deleted.rows.length > 0;
  });
}
