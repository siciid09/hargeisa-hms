import { query } from '@/lib/database';
import type { PoolClient } from 'pg';
import type { PermissionCode } from '@/lib/permission-codes';
import { ACTIVE_STAFF_EMPLOYMENT_SQL } from '@/lib/staff-access';

/** Check an organization permission at the selected facility/department in the caller's transaction. */
export async function hasPermissionForActor(
  client: PoolClient,
  authUserId: string,
  organizationId: string,
  permission: PermissionCode,
  facilityId: string,
  departmentId: string | null = null,
): Promise<boolean> {
  const result = await client.query<{ allowed: boolean }>(`
    SELECT EXISTS (
      SELECT 1
      FROM hms.app_users u
      JOIN hms.staff s ON s.user_id = u.id
      JOIN hms.user_roles ur ON ur.user_id = u.id
      JOIN hms.roles r ON r.id = ur.role_id
      JOIN hms.role_permissions rp ON rp.role_id = r.id
      JOIN hms.permissions p ON p.id = rp.permission_id
      WHERE u.auth_user_id = $1
        AND u.status = 'active'
        AND ${ACTIVE_STAFF_EMPLOYMENT_SQL}
        AND s.organization_id = $2
        AND ur.active = true
        AND (ur.facility_id IS NULL OR ur.facility_id = $4)
        AND (ur.department_id IS NULL OR ($5::uuid IS NOT NULL AND ur.department_id = $5::uuid))
        AND r.active = true
        AND (r.organization_id = $2 OR r.organization_id IS NULL)
        AND p.code = $3
        AND (ur.starts_at IS NULL OR ur.starts_at <= now())
        AND (ur.ends_at IS NULL OR ur.ends_at >= now())
    ) AS allowed
  `, [authUserId, organizationId, permission, facilityId, departmentId]);
  return result.rows[0]?.allowed === true;
}

/** Lists organization-wide permissions assigned to an active account. */
export async function findUnscopedUserPermissionCodes(
  authUserId: string,
  organizationId: string
): Promise<string[]> {
  const result = await query<{ code: string }>(
    `
      SELECT DISTINCT p.code
      FROM hms.app_users u
      INNER JOIN hms.staff s ON s.user_id = u.id
      INNER JOIN hms.user_roles ur ON ur.user_id = u.id
      INNER JOIN hms.roles r ON r.id = ur.role_id
      INNER JOIN hms.role_permissions rp ON rp.role_id = r.id
      INNER JOIN hms.permissions p ON p.id = rp.permission_id
      WHERE u.auth_user_id = $1
        AND u.status = 'active'
        AND ${ACTIVE_STAFF_EMPLOYMENT_SQL}
        AND s.organization_id = $2
        AND ur.active = true
        AND ur.facility_id IS NULL
        AND ur.department_id IS NULL
        AND r.active = true
        AND (r.organization_id = $2 OR r.organization_id IS NULL)
        AND (ur.starts_at IS NULL OR ur.starts_at <= now())
        AND (ur.ends_at IS NULL OR ur.ends_at >= now())
      ORDER BY p.code;
    `,
    [authUserId, organizationId]
  );
  return result.rows.map((row) => row.code);
}

export interface AuthorizationPermissionRow {
  user_id: string;
  permission_id: string;
  permission_code: string;
  role_id: string;
  role_code: string;
  role_name: string;
  facility_id: string | null;
  department_id: string | null;
  role_is_system: boolean;
}

export async function findAppUserIdByAuthUserId(
  authUserId: string
): Promise<string | null> {
  const sql = `
    SELECT
      id
    FROM hms.app_users
    WHERE
      auth_user_id = $1
    LIMIT 1;
  `;

  const result =
    await query<{
      id: string;
    }>(
      sql,
      [authUserId]
    );

  return result.rows[0]?.id ?? null;
}

export async function userBelongsToOrganization(
  authUserId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT
      1
    FROM hms.app_users u
    INNER JOIN hms.staff s
      ON s.user_id = u.id
    WHERE
      u.auth_user_id = $1
      AND s.organization_id = $2
      AND u.status = 'active'
      AND ${ACTIVE_STAFF_EMPLOYMENT_SQL}
    LIMIT 1;
  `;

  const result =
    await query<{
      "?column?": number;
    }>(
      sql,
      [
        authUserId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function findUserPermissionAssignments(
  authUserId: string,
  organizationId: string,
  permissionCode: string,
  facilityId?: string | null,
  departmentId?: string | null
): Promise<AuthorizationPermissionRow[]> {
  const sql = `
    SELECT
      u.id AS user_id,

      p.id AS permission_id,
      p.code AS permission_code,

      r.id AS role_id,
      r.code AS role_code,
      r.name AS role_name,

      ur.facility_id,
      ur.department_id,

      r.is_system_role AS role_is_system

    FROM hms.app_users u

    INNER JOIN hms.staff s
      ON s.user_id = u.id

    INNER JOIN hms.user_roles ur
      ON ur.user_id = u.id

    INNER JOIN hms.roles r
      ON r.id = ur.role_id

    INNER JOIN hms.role_permissions rp
      ON rp.role_id = r.id

    INNER JOIN hms.permissions p
      ON p.id = rp.permission_id

    WHERE
      u.auth_user_id = $1

      AND s.organization_id = $2

      AND u.status = 'active'
      AND ${ACTIVE_STAFF_EMPLOYMENT_SQL}

      AND r.active = true

      AND ur.active = true

      AND (
        r.organization_id = $2
        OR r.organization_id IS NULL
      )

      AND p.code = $3

      AND (
        ur.starts_at IS NULL
        OR ur.starts_at <= now()
      )

      AND (
        ur.ends_at IS NULL
        OR ur.ends_at >= now()
      )

      /*
       * If a facility is requested, the facility itself
       * must belong to the authenticated organization.
       *
       * This prevents an organization-wide role from
       * accidentally authorizing access to another
       * organization's facility.
       */
      AND (
        $4::uuid IS NULL
        OR EXISTS (
          SELECT 1
          FROM hms.facilities f
          WHERE
            f.id = $4::uuid
            AND f.organization_id = $2
        )
      )

      /*
       * If a department is requested, the department
       * must belong to the authenticated organization.
       *
       * If a facility is also requested, the department
       * must belong to that exact facility.
       */
      AND (
        $5::uuid IS NULL
        OR EXISTS (
          SELECT 1
          FROM hms.departments d
          INNER JOIN hms.facilities df
            ON df.id = d.facility_id
          WHERE
            d.id = $5::uuid
            AND df.organization_id = $2
            AND (
              $4::uuid IS NULL
              OR d.facility_id = $4::uuid
            )
        )
      )

      /*
       * Facility assignment scope.
       *
       * No facility requested:
       * only an unscoped assignment qualifies.
       *
       * Facility requested:
       * an unscoped assignment applies to facilities
       * inside the authenticated organization, while
       * a scoped assignment applies only to that facility.
       */
      AND (
        (
          $4::uuid IS NULL
          AND ur.facility_id IS NULL
        )
        OR
        (
          $4::uuid IS NOT NULL
          AND (
            ur.facility_id IS NULL
            OR ur.facility_id = $4::uuid
          )
        )
      )

      /*
       * Department assignment scope.
       *
       * No department requested:
       * only an unscoped department assignment qualifies.
       *
       * Department requested:
       * an unscoped assignment applies to departments
       * inside the authorized organization/resource,
       * while a scoped assignment applies only to that
       * department.
       */
      AND (
        (
          $5::uuid IS NULL
          AND ur.department_id IS NULL
        )
        OR
        (
          $5::uuid IS NOT NULL
          AND (
            ur.department_id IS NULL
            OR ur.department_id = $5::uuid
          )
        )
      )

    ORDER BY
      r.is_system_role DESC,
      r.name ASC,
      ur.id ASC;
  `;

  const result =
    await query<AuthorizationPermissionRow>(
      sql,
      [
        authUserId,
        organizationId,
        permissionCode,
        facilityId ?? null,
        departmentId ?? null,
      ]
    );

  return result.rows;
}

export async function checkUserPermission(
  authUserId: string,
  organizationId: string,
  permissionCode: string,
  facilityId?: string | null,
  departmentId?: string | null
): Promise<AuthorizationPermissionRow[]> {
  return findUserPermissionAssignments(
    authUserId,
    organizationId,
    permissionCode,
    facilityId,
    departmentId
  );
}
