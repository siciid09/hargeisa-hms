/**
 * src/modules/users/user.repository.ts
 *
 * Database access for:
 * - hms.app_users
 * - hms.staff.user_id
 *
 * Important:
 * app_users does NOT have organization_id in the existing schema.
 * Tenant ownership is therefore established through hms.staff
 * when a user is linked to a staff member.
 */

import {
  PoolClient,
} from 'pg';
import { ConflictError } from '@/lib/errors';
import { wordsMatchSql } from '@/lib/search-sql';
import {
  query,
  transaction,
} from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import {
  AppUserRow,
  CreateAppUserDTO,
  OrganizationUserRow,
  UpdateAppUserDTO,
  UserMutationContext,
} from './user.types';

/**
 * Explicit mapping for safe dynamic UPDATE statements.
 */
const APP_USER_COLUMN_MAP: Record<
  keyof UpdateAppUserDTO,
  string
> = {
  authUserId: 'auth_user_id',
  username: 'username',
  email: 'email',
  phone: 'phone',
  status: 'status',
  lastLoginAt: 'last_login_at',
  locale: 'locale',
  metadata: 'metadata',
};

const SAFE_USER_AUDIT_FIELDS = new Set(['status', 'locale']);

type SqlParam =
  | string
  | number
  | boolean
  | null
  | Record<string, unknown>
  | Date;

/**
 * ============================================================
 * BASIC USER OPERATIONS
 * ============================================================
 */

/**
 * Creates an application user.
 *
 * app_users itself has no organization_id, so this operation
 * only creates the global application-account record.
 *
 * Tenant-sensitive access is handled when the user is linked
 * to a staff record.
 */
export async function createAppUser(
  data: CreateAppUserDTO,
  context: UserMutationContext
): Promise<AppUserRow> {
  const sql = `
    INSERT INTO hms.app_users (
      auth_user_id,
      username,
      email,
      phone,
      status,
      last_login_at,
      locale,
      metadata
    )
    VALUES (
      $1,
      $2,
      $3,
      $4,
      COALESCE($5, 'active'),
      $6,
      COALESCE($7, 'en'),
      $8
    )
    RETURNING
      id,
      auth_user_id,
      username,
      email,
      phone,
      status,
      last_login_at,
      locale,
      metadata,
      created_at,
      updated_at;
  `;

  const values: SqlParam[] = [
    data.authUserId ?? null,
    data.username ?? null,
    data.email ?? null,
    data.phone ?? null,
    data.status ?? 'active',
    data.lastLoginAt ?? null,
    data.locale ?? 'en',
    data.metadata ?? {},
  ];

  return transaction(async (client: PoolClient) => {
    const result = await client.query<AppUserRow>(sql, values);
    const user = result.rows[0];
    if (!user) throw new Error('APP_USER_CREATE_RETURNED_NO_ROW');

    await writeAuditEvent(client, {
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: 'user.created',
      entityType: 'app_user',
      entityId: user.id,
    });

    return user;
  });
}

/**
 * Gets an app user by its internal ID.
 *
 * SECURITY:
 * The user must be linked to a staff record belonging to
 * the authenticated organization.
 *
 * This prevents one organization from reading another
 * organization's linked application users.
 */
export async function findAppUserByIdForOrganization(
  organizationId: string,
  userId: string
): Promise<AppUserRow | null> {
  const sql = `
    SELECT DISTINCT
      u.id,
      u.auth_user_id,
      u.username,
      u.email,
      u.phone,
      u.status,
      u.last_login_at,
      u.locale,
      u.metadata,
      u.created_at,
      u.updated_at
    FROM hms.app_users u
    INNER JOIN hms.staff s
      ON s.user_id = u.id
    WHERE u.id = $1
      AND s.organization_id = $2
    LIMIT 1;
  `;

  const result = await query<AppUserRow>(
    sql,
    [userId, organizationId]
  );

  return result.rows[0] ?? null;
}

/**
 * Finds an app user by Supabase Auth user ID.
 *
 * This is useful during account linking.
 */
export async function findAppUserByAuthUserId(
  authUserId: string
): Promise<AppUserRow | null> {
  const sql = `
    SELECT
      id,
      auth_user_id,
      username,
      email,
      phone,
      status,
      last_login_at,
      locale,
      metadata,
      created_at,
      updated_at
    FROM hms.app_users
    WHERE auth_user_id = $1
    LIMIT 1;
  `;

  const result = await query<AppUserRow>(
    sql,
    [authUserId]
  );

  return result.rows[0] ?? null;
}

/**
 * Searches application users that are linked to staff
 * inside the authenticated organization.
 */
export async function searchAppUsers(
  organizationId: string,
  searchParam: string | undefined,
  status: string | undefined,
  limit: number,
  offset: number
): Promise<{
  rows: AppUserRow[];
  total: number;
}> {
  let sql = `
    SELECT DISTINCT
      u.*
    FROM hms.app_users u
    INNER JOIN hms.staff s
      ON s.user_id = u.id
    WHERE s.organization_id = $1
  `;

  let countSql = `
    SELECT COUNT(DISTINCT u.id)::bigint AS count
    FROM hms.app_users u
    INNER JOIN hms.staff s
      ON s.user_id = u.id
    WHERE s.organization_id = $1
  `;

  const values: SqlParam[] = [
    organizationId,
  ];

  let paramIndex = 2;

  if (searchParam) {
    const searchClause = `
      AND (
        u.username ILIKE $${paramIndex}
        OR u.email ILIKE $${paramIndex}
        OR u.phone ILIKE $${paramIndex}
      )
    `;

    sql += searchClause;
    countSql += searchClause;

    values.push(
      `%${searchParam}%`
    );

    paramIndex++;
  }

  if (status) {
    const statusClause = `
      AND u.status = $${paramIndex}
    `;

    sql += statusClause;
    countSql += statusClause;

    values.push(status);

    paramIndex++;
  }

  sql += `
    ORDER BY u.created_at DESC
    LIMIT $${paramIndex}
    OFFSET $${paramIndex + 1}
  `;

  const [dataResult, countResult] =
    await Promise.all([
      query<AppUserRow>(
        sql,
        [
          ...values,
          limit,
          offset,
        ]
      ),

      query<{
        count: string;
      }>(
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
 * Updates an app user only when that user is linked to
 * staff belonging to the authenticated organization.
 */
export async function updateAppUserForOrganization(
  context: UserMutationContext,
  userId: string,
  data: UpdateAppUserDTO
): Promise<AppUserRow | null> {
  const setClauses: string[] = [];
  const changedPredicates: string[] = [];
  const changedFields: string[] = [];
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
      APP_USER_COLUMN_MAP[
        key as keyof UpdateAppUserDTO
      ];

    if (!dbColumn) {
      continue;
    }

    setClauses.push(
      `${dbColumn} = $${paramIndex}`
    );
    changedPredicates.push(
      `u.${dbColumn} IS DISTINCT FROM $${paramIndex}`
    );
    changedFields.push(key);

    values.push(value as SqlParam);

    paramIndex++;
  }

  values.push(
    userId,
    context.organizationId
  );

  const selectSql = `
    SELECT
      u.id,
      u.auth_user_id,
      u.username,
      u.email,
      u.phone,
      u.status,
      u.last_login_at,
      u.locale,
      u.metadata,
      u.created_at,
      u.updated_at
    FROM hms.app_users u
    WHERE u.id = $1
      AND EXISTS (
        SELECT 1
        FROM hms.staff s
        WHERE s.user_id = u.id
          AND s.organization_id = $2
      )
    FOR UPDATE OF u;
  `;

  return transaction(async (client: PoolClient) => {
    const existingResult = await client.query<AppUserRow>(selectSql, [userId, context.organizationId]);
    const existing = existingResult.rows[0];
    if (!existing) return null;
    if (setClauses.length === 0) {
      const currentResult = await client.query<AppUserRow>(selectSql, [userId, context.organizationId]);
      return currentResult.rows[0] ?? null;
    }

    const updateSql = `
    UPDATE hms.app_users u
    SET
      ${setClauses.join(', ')},
      updated_at = now()
    WHERE u.id = $${paramIndex}
      AND EXISTS (
        SELECT 1
        FROM hms.staff s
        WHERE s.user_id = u.id
          AND s.organization_id = $${paramIndex + 1}
      )
      AND (${changedPredicates.join(' OR ')})
    RETURNING
      u.id,
      u.auth_user_id,
      u.username,
      u.email,
      u.phone,
      u.status,
      u.last_login_at,
      u.locale,
      u.metadata,
      u.created_at,
      u.updated_at;
  `;

    const result = await client.query<AppUserRow>(updateSql, values);
    const updated = result.rows[0];
    if (!updated) {
      // A concurrent unlink may have removed the organization's access
      // between the locked read and the scoped UPDATE. Recheck before
      // treating this as a valid no-op update.
      const currentResult = await client.query<AppUserRow>(selectSql, [userId, context.organizationId]);
      return currentResult.rows[0] ?? null;
    }

    await writeAuditEvent(client, {
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: 'user.updated',
      entityType: 'app_user',
      entityId: updated.id,
      newValues: {
        changedFields: changedFields.filter((field) => SAFE_USER_AUDIT_FIELDS.has(field)),
      },
    });

    return updated;
  });
}
/**
 * Checks whether a Staff member belongs to the
 * authenticated organization.
 *
 * Returns the Staff ID when found.
 * Returns null when the Staff member does not
 * belong to the organization.
 */
export async function findStaffForOrganization(
  organizationId: string,
  staffId: string
): Promise<string | null> {
  const sql = `
    SELECT id
    FROM hms.staff
    WHERE id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result = await query<{
    id: string;
  }>(
    sql,
    [staffId, organizationId]
  );

  return result.rows[0]?.id ?? null;
}
/**
 * ============================================================
 * STAFF ↔ APP USER LINKING
 * ============================================================
 */

/**
 * Returns the currently linked app user for a Staff member.
 */
export async function getUserForStaff(
  organizationId: string,
  staffId: string
): Promise<AppUserRow | null> {
  const sql = `
    SELECT
      u.id,
      u.auth_user_id,
      u.username,
      u.email,
      u.phone,
      u.status,
      u.last_login_at,
      u.locale,
      u.metadata,
      u.created_at,
      u.updated_at
    FROM hms.staff s
    INNER JOIN hms.app_users u
      ON u.id = s.user_id
    WHERE s.id = $1
      AND s.organization_id = $2
    LIMIT 1;
  `;

  const result = await query<AppUserRow>(
    sql,
    [staffId, organizationId]
  );

  return result.rows[0] ?? null;
}

/**
 * Links an existing app user to a Staff member.
 *
 * Security:
 * - Staff must belong to the authenticated organization.
 * - App user must exist.
 * - App user cannot already be linked to another Staff record.
 * - Staff cannot already be linked to a different app user.
 *
 * The whole operation runs inside one transaction.
 */
export async function linkUserToStaff(
  context: UserMutationContext,
  staffId: string,
  appUserId: string
): Promise<AppUserRow | null> {
  return transaction(async (client: PoolClient) => {
    /**
     * 1. Lock and verify Staff ownership.
     */
    const staffResult = await client.query<{
      id: string;
      user_id: string | null;
    }>(
      `
        SELECT
          id,
          user_id
        FROM hms.staff
        WHERE id = $1
          AND organization_id = $2
        FOR UPDATE;
      `,
      [staffId, context.organizationId]
    );

    const staff = staffResult.rows[0];

    if (!staff) {
      return null;
    }

    /**
     * 2. Do not replace an existing different link.
     */
    if (
      staff.user_id !== null &&
      staff.user_id !== appUserId
    ) {
      throw new ConflictError(
        'This staff member is already linked to another application user.'
      );
    }

    /**
     * 3. Verify the application user exists.
     */
    const userResult = await client.query<{
      id: string;
      auth_user_id: string | null;
      username: string | null;
      email: string | null;
      phone: string | null;
      status: string;
      last_login_at: Date | null;
      locale: string | null;
      metadata: Record<string, unknown>;
      created_at: Date;
      updated_at: Date;
    }>(
      `
        SELECT
          id,
          auth_user_id,
          username,
          email,
          phone,
          status,
          last_login_at,
          locale,
          metadata,
          created_at,
          updated_at
        FROM hms.app_users
        WHERE id = $1
        LIMIT 1;
      `,
      [appUserId]
    );

    const appUser = userResult.rows[0];

    if (!appUser) {
      return null;
    }

    /**
     * 4. Prevent the same app user from being linked
     *    to another Staff record.
     */
    const existingLinkResult = await client.query<{
      id: string;
    }>(
      `
        SELECT id
        FROM hms.staff
        WHERE user_id = $1
          AND id <> $2
        LIMIT 1;
      `,
      [appUserId, staffId]
    );

    if (existingLinkResult.rows[0]) {
      throw new ConflictError(
        'This application user is already linked to another staff member.'
      );
    }

    /**
     * 5. If the exact same link already exists,
     *    return the existing app user without changing anything.
     */
    if (staff.user_id === appUserId) {
      return appUser;
    }

    /**
     * 6. Create the Staff → app_user link.
     */
    const updateResult = await client.query<{
      id: string;
      user_id: string;
    }>(
      `
        UPDATE hms.staff
        SET
          user_id = $1,
          updated_at = now()
        WHERE id = $2
          AND organization_id = $3
        RETURNING
          id,
          user_id;
      `,
      [appUserId, staffId, context.organizationId]
    );

    if (!updateResult.rows[0]) {
      return null;
    }

    await writeAuditEvent(client, {
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: 'staff.user_linked',
      entityType: 'staff',
      entityId: staffId,
      newValues: { linkState: 'linked' },
    });

    return appUser;
  });
}

/**
 * Unlinks the application user from a Staff member.
 *
 * The app_user record itself is NOT deleted.
 */
export async function unlinkUserFromStaff(
  context: UserMutationContext,
  staffId: string
): Promise<boolean> {
  return transaction(async (client: PoolClient) => {
    const staffResult = await client.query<{ id: string; user_id: string | null }>(`
      SELECT id, user_id
      FROM hms.staff
      WHERE id = $1 AND organization_id = $2
      FOR UPDATE;
    `, [staffId, context.organizationId]);
    const staff = staffResult.rows[0];
    if (!staff) return false;
    if (staff.user_id === null) return true;

    const result = await client.query<{ id: string }>(`
      UPDATE hms.staff
      SET user_id = NULL, updated_at = now()
      WHERE id = $1 AND organization_id = $2 AND user_id IS NOT NULL
      RETURNING id;
    `, [staffId, context.organizationId]);
    if (!result.rows[0]) return false;

    await writeAuditEvent(client, {
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: 'staff.user_unlinked',
      entityType: 'staff',
      entityId: staffId,
      oldValues: { linkState: 'linked' },
      newValues: { linkState: 'unlinked' },
    });

    return true;
  });
}

export async function searchOrganizationUserAccess(
  organizationId: string,
  searchTerm: string | undefined,
  status: string | undefined,
  roleId: string | undefined,
  includeRoles: boolean,
  limit: number,
  offset: number
): Promise<{ rows: OrganizationUserRow[]; total: number; statuses: string[] }> {
  const values: SqlParam[] = [organizationId];
  let paramIndex = 2;
  let filters = '';

  if (searchTerm) {
    filters += `
      AND (
        u.username ILIKE $${paramIndex}
        OR u.email ILIKE $${paramIndex}
        OR u.phone ILIKE $${paramIndex}
        OR s.first_name ILIKE $${paramIndex}
        OR s.middle_name ILIKE $${paramIndex}
        OR s.last_name ILIKE $${paramIndex}
        OR s.display_name ILIKE $${paramIndex}
        OR u.metadata->>'displayName' ILIKE $${paramIndex}
        -- Every word somewhere in the name, username or email (backlog 2026-11-22 item 8).
        OR ${wordsMatchSql(`concat_ws(' ', s.first_name, s.middle_name, s.last_name, s.display_name, u.metadata->>'displayName', u.username, u.email)`, `$${paramIndex}`)}
        -- Phone in any form: 063 412 3456, +252 63 412 3456, or the last digits.
        OR (length(regexp_replace($${paramIndex}::text, '\\D', '', 'g')) >= 3 AND btrim($${paramIndex}::text, '% ') ~ '^[0-9+()./ -]+$'
          AND regexp_replace(regexp_replace(regexp_replace(coalesce(u.phone, ''), '\\D', '', 'g'), '^(00252|252)', ''), '^0+', '')
            LIKE '%' || regexp_replace(regexp_replace(regexp_replace($${paramIndex}::text, '\\D', '', 'g'), '^(00252|252)', ''), '^0+', '') || '%')
      )
    `;
    values.push(`%${searchTerm}%`);
    paramIndex++;
  }

  if (status) {
    filters += ` AND u.status = $${paramIndex}`;
    values.push(status);
    paramIndex++;
  }

  if (roleId) {
    filters += `
      AND EXISTS (
        SELECT 1
        FROM hms.user_roles filter_ur
        INNER JOIN hms.roles filter_r ON filter_r.id = filter_ur.role_id
        WHERE filter_ur.user_id = u.id
          AND filter_ur.active = true
          AND (filter_ur.starts_at IS NULL OR filter_ur.starts_at <= now())
          AND (filter_ur.ends_at IS NULL OR filter_ur.ends_at >= now())
          AND filter_r.active = true
          AND (filter_r.organization_id = $1 OR filter_r.organization_id IS NULL)
          AND filter_ur.role_id = $${paramIndex}::uuid
      )
    `;
    values.push(roleId);
    paramIndex++;
  }

  const rowsSql = `
    SELECT
      u.id,
      u.username,
      u.email,
      u.phone,
      u.status,
      u.last_login_at,
      u.created_at,
      u.updated_at,
      COALESCE(
        NULLIF(BTRIM(s.display_name), ''),
        NULLIF(BTRIM(CONCAT_WS(' ', s.first_name, s.middle_name, s.last_name)), ''),
        CASE WHEN LOWER(COALESCE(u.metadata->>'displayName', '')) IN ('patient', 'staff') THEN NULL
             ELSE NULLIF(BTRIM(u.metadata->>'displayName'), '') END,
        NULLIF(BTRIM(u.username), ''),
        NULLIF(BTRIM(u.email), ''),
        'Unknown user'
      ) AS display_name,
      s.id AS staff_id,
      s.employee_number,
      s.employment_status,
      ${includeRoles ? `COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'assignmentId', ur.id,
          'roleId', r.id,
          'code', r.code,
          'name', r.name,
          'description', r.description,
          'active', ur.active,
          'startsAt', ur.starts_at,
          'endsAt', ur.ends_at
        ) ORDER BY r.name, ur.id)
        FROM hms.user_roles ur
        INNER JOIN hms.roles r ON r.id = ur.role_id
        WHERE ur.user_id = u.id
          AND ur.active = true
          AND (ur.starts_at IS NULL OR ur.starts_at <= now())
          AND (ur.ends_at IS NULL OR ur.ends_at >= now())
          AND r.active = true
          AND (r.organization_id = $1 OR r.organization_id IS NULL)
      ), '[]'::jsonb)` : `'[]'::jsonb`} AS roles,
      COUNT(*) OVER() AS total_count
    FROM hms.app_users u
    INNER JOIN hms.staff s ON s.user_id = u.id
    WHERE s.organization_id = $1
    ${filters}
    ORDER BY u.created_at DESC, u.id
    LIMIT $${paramIndex}
    OFFSET $${paramIndex + 1}
  `;
  const result = await query<OrganizationUserRow>(rowsSql, [...values, limit, offset]);

  const countSql = `
    SELECT COUNT(DISTINCT u.id)::bigint AS count
    FROM hms.app_users u
    INNER JOIN hms.staff s ON s.user_id = u.id
    WHERE s.organization_id = $1
    ${filters}
  `;
  const countResult = await query<{ count: string }>(countSql, values);
  const statusResult = await query<{ status: string }>(
    `SELECT DISTINCT u.status FROM hms.app_users u INNER JOIN hms.staff s ON s.user_id = u.id WHERE s.organization_id = $1 ORDER BY u.status`,
    [organizationId]
  );

  return {
    rows: result.rows,
    total: Number(countResult.rows[0]?.count ?? 0),
    statuses: statusResult.rows.map((row) => row.status),
  };
}

export async function findOrganizationUserAccess(
  organizationId: string,
  userId: string,
  includeRoles: boolean,
  includeEffectivePermissions: boolean
): Promise<OrganizationUserRow | null> {
  const result = await query<OrganizationUserRow>(
    `
      SELECT
        u.id, u.username, u.email, u.phone, u.status, u.last_login_at,
        u.created_at, u.updated_at,
        COALESCE(
          NULLIF(BTRIM(s.display_name), ''),
          NULLIF(BTRIM(CONCAT_WS(' ', s.first_name, s.middle_name, s.last_name)), ''),
          CASE WHEN LOWER(COALESCE(u.metadata->>'displayName', '')) IN ('patient', 'staff') THEN NULL
               ELSE NULLIF(BTRIM(u.metadata->>'displayName'), '') END,
          NULLIF(BTRIM(u.username), ''), NULLIF(BTRIM(u.email), ''), 'Unknown user'
        ) AS display_name,
        s.id AS staff_id, s.employee_number, s.employment_status,
        ${includeRoles ? `COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'assignmentId', ur.id, 'roleId', r.id, 'code', r.code,
            'name', r.name, 'description', r.description, 'active', ur.active,
            'startsAt', ur.starts_at, 'endsAt', ur.ends_at
          ) ORDER BY r.name, ur.id)
          FROM hms.user_roles ur
          INNER JOIN hms.roles r ON r.id = ur.role_id
          WHERE ur.user_id = u.id
            AND ur.active = true
            AND (ur.starts_at IS NULL OR ur.starts_at <= now())
            AND (ur.ends_at IS NULL OR ur.ends_at >= now())
            AND r.active = true
            AND (r.organization_id = $1 OR r.organization_id IS NULL)
        ), '[]'::jsonb)` : `'[]'::jsonb`} AS roles,
        ${includeEffectivePermissions ? `COALESCE((
          SELECT jsonb_agg(DISTINCT p.code ORDER BY p.code)
          FROM hms.user_roles ur
          INNER JOIN hms.roles r ON r.id = ur.role_id
          INNER JOIN hms.role_permissions rp ON rp.role_id = r.id
          INNER JOIN hms.permissions p ON p.id = rp.permission_id
          WHERE ur.user_id = u.id
            AND ur.active = true
            AND (ur.starts_at IS NULL OR ur.starts_at <= now())
            AND (ur.ends_at IS NULL OR ur.ends_at >= now())
            AND r.active = true
            AND (r.organization_id = $1 OR r.organization_id IS NULL)
        ), '[]'::jsonb)` : `'[]'::jsonb`} AS effective_permissions
      FROM hms.app_users u
      INNER JOIN hms.staff s ON s.user_id = u.id
      WHERE u.id = $2::uuid AND s.organization_id = $1
      LIMIT 1
    `,
    [organizationId, userId]
  );
  return result.rows[0] ?? null;
}
