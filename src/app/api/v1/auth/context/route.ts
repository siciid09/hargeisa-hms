import { NextRequest } from 'next/server';
import { getAuthContext } from '@/lib/auth';
import { query } from '@/lib/database';
import { findUnscopedUserPermissionCodes } from '@/modules/rbac/authorization.repository';
import { errorResponse, successResponse } from '@/lib/response';

interface ContextRow {
  app_user_id: string;
  username: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  metadata: Record<string, unknown> | null;
  role_id: string;
  role_code: string;
  role_name: string;
  permission_code: string | null;
}

export async function GET(req: NextRequest) {
  try {
    const auth = await getAuthContext(req);
    const result = await query<ContextRow>(
      `
        SELECT DISTINCT
          u.id AS app_user_id,
          u.username,
          u.email,
          u.phone,
          u.status,
          u.metadata,
          r.id AS role_id,
          r.code AS role_code,
          r.name AS role_name,
          p.code AS permission_code
        FROM hms.app_users u
        INNER JOIN hms.staff s ON s.user_id = u.id
        INNER JOIN hms.user_roles ur ON ur.user_id = u.id
        INNER JOIN hms.roles r ON r.id = ur.role_id
        LEFT JOIN hms.role_permissions rp ON rp.role_id = r.id
        LEFT JOIN hms.permissions p ON p.id = rp.permission_id
        WHERE u.auth_user_id = $1
          AND u.status = 'active'
          AND s.organization_id = $2
          AND ur.active = true
          AND r.active = true
          AND (ur.starts_at IS NULL OR ur.starts_at <= now())
          AND (ur.ends_at IS NULL OR ur.ends_at >= now())
          AND (r.organization_id = $2 OR r.organization_id IS NULL)
        ORDER BY role_name, permission_code;
      `,
      [auth.userId, auth.organizationId]
    );
    const rows = result.rows as ContextRow[];
    const first = rows[0];
    if (!first) return successResponse({ user: null, role: { code: auth.role, name: auth.roleName }, organizationId: auth.organizationId, organizationName: auth.organizationName, roles: [], permissions: [], organizationWidePermissions: [] });

    const roles = Array.from(new Map(rows.map((row) => [row.role_id, {
      id: row.role_id,
      code: row.role_code,
      name: row.role_name,
    }])).values());
    const permissions = Array.from(new Set(rows.flatMap((row) => row.permission_code ? [row.permission_code] : [])));
    const organizationWidePermissions = await findUnscopedUserPermissionCodes(auth.userId, auth.organizationId);
    const departments = await query<{ department_id: string; facility_id: string }>(`SELECT sa.department_id, d.facility_id FROM hms.staff_department_assignments sa JOIN hms.departments d ON d.id = sa.department_id JOIN hms.staff s ON s.id = sa.staff_id AND s.organization_id = $2
      JOIN hms.app_users u ON u.id = s.user_id WHERE u.auth_user_id = $1 AND sa.active AND (sa.ends_at IS NULL OR sa.ends_at > now())`, [auth.userId, auth.organizationId]);
    const metadata = first.metadata && typeof first.metadata === 'object' ? first.metadata : {};
    const metadataDisplayName = typeof metadata.displayName === 'string' ? metadata.displayName.trim() : '';
    const displayName = metadataDisplayName && !/^(patient|staff)$/i.test(metadataDisplayName)
      ? metadataDisplayName
      : first.username;

    return successResponse({
      user: {
        id: first.app_user_id,
        authUserId: auth.userId,
        username: first.username,
        email: first.email,
        phone: first.phone,
        status: first.status,
        displayName,
      },
      role: { code: auth.role, name: auth.roleName },
      organizationId: auth.organizationId,
      organizationName: auth.organizationName,
      roles,
      permissions,
      organizationWidePermissions,
      departmentIds: (departments.rows ?? []).map((d) => d.department_id),
      facilityIds: [...new Set((departments.rows ?? []).map((d) => d.facility_id))],
    });
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
