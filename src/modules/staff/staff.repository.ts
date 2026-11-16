/**
 * src/modules/staff/staff.repository.ts
 *
 * Database layer for:
 * - hms.staff
 * - hms.staff_department_assignments
 *
 * All Staff queries are tenant scoped.
 * Department assignments are additionally checked through:
 *
 * staff
 *   ↓
 * organization
 *
 * department
 *   ↓
 * facility
 *   ↓
 * organization
 */

import { query, transaction } from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import {
  CreateStaffDTO,
  CreateStaffDepartmentAssignmentDTO,
  StaffDepartmentAssignmentRow,
  StaffRow,
  UpdateStaffDTO,
  UpdateStaffDepartmentAssignmentDTO,
} from './staff.types';

/**
 * Explicit Staff column mapping.
 *
 * This prevents arbitrary object keys from becoming SQL
 * identifiers inside UPDATE statements.
 */
const STAFF_COLUMN_MAP: Record<
  keyof UpdateStaffDTO,
  string
> = {
  employeeNumber:
    'employee_number',

  firstName:
    'first_name',

  middleName:
    'middle_name',

  lastName:
    'last_name',

  displayName:
    'display_name',

  sexAtBirth:
    'sex_at_birth',

  dateOfBirth:
    'date_of_birth',

  phone:
    'phone',

  email:
    'email',

  nationalId:
    'national_id',

  passportNumber:
    'passport_number',

  hireDate:
    'hire_date',

  terminationDate:
    'termination_date',

  employmentStatus:
    'employment_status',

  professionalTitle:
    'professional_title',

  licenseNumber:
    'license_number',

  licenseExpiryDate:
    'license_expiry_date',

  metadata:
    'metadata',
};

/**
 * Explicit Department Assignment column mapping.
 */
const DEPARTMENT_ASSIGNMENT_COLUMN_MAP: Record<
  keyof UpdateStaffDepartmentAssignmentDTO,
  string
> = {
  department_id:
    'department_id',

  job_title:
    'job_title',

  is_primary:
    'is_primary',

  starts_at:
    'starts_at',

  ends_at:
    'ends_at',

  active:
    'active',
};

/**
 * Values safely accepted by PostgreSQL parameters
 * used by this module.
 */
type SqlParam =
  | string
  | number
  | boolean
  | null
  | Record<string, unknown>
  | Date;

/**
 * ============================================================
 * PHASE 5A — STAFF
 * ============================================================
 */

export async function createStaff(
  organizationId: string,
  authUserId: string,
  data: CreateStaffDTO
): Promise<StaffRow> {
  const sql = `
    INSERT INTO hms.staff (
      organization_id,
      employee_number,
      first_name,
      middle_name,
      last_name,
      display_name,
      sex_at_birth,
      date_of_birth,
      phone,
      email,
      national_id,
      passport_number,
      hire_date,
      employment_status,
      professional_title,
      license_number,
      license_expiry_date,
      metadata
    )
    VALUES (
      $1,
      $2,
      $3,
      $4,
      $5,
      $6,
      $7,
      $8,
      $9,
      $10,
      $11,
      $12,
      $13,
      COALESCE($14, 'active'),
      $15,
      $16,
      $17,
      $18
    )
    RETURNING *;
  `;

  const values: SqlParam[] = [
    organizationId,

    data.employeeNumber ?? null,

    data.firstName,

    data.middleName ?? null,

    data.lastName ?? null,

    data.displayName ?? null,

    data.sexAtBirth ?? null,

    data.dateOfBirth ?? null,

    data.phone ?? null,

    data.email ?? null,

    data.nationalId ?? null,

    data.passportNumber ?? null,

    data.hireDate ?? null,

    data.employmentStatus ?? 'active',

    data.professionalTitle ?? null,

    data.licenseNumber ?? null,

    data.licenseExpiryDate ?? null,

    data.metadata ?? {},
  ];

  return transaction(async (client) => {
    const result = await client.query<StaffRow>(sql, values);
    const staff = result.rows[0];
    if (!staff) throw new Error('Staff record was not created.');
    await writeAuditEvent(client, {
      organizationId,
      authUserId,
      action: 'STAFF_CREATED',
      entityType: 'staff',
      entityId: staff.id,
      newValues: { staffId: staff.id, employeeNumber: staff.employee_number },
    });
    return staff;
  });
}

export async function findStaffById(
  organizationId: string,
  staffId: string
): Promise<StaffRow | null> {
  const sql = `
    SELECT *
    FROM hms.staff
    WHERE id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result = await query<StaffRow>(
    sql,
    [staffId, organizationId]
  );

  return result.rows[0] ?? null;
}

export async function searchStaff(
  organizationId: string,
  searchParam: string | undefined,
  employmentStatus: string | undefined,
  limit: number,
  offset: number
): Promise<{
  rows: StaffRow[];
  total: number;
}> {
  let sql = `
    SELECT *
    FROM hms.staff
    WHERE organization_id = $1
  `;

  let countSql = `
    SELECT COUNT(*)::bigint AS count
    FROM hms.staff
    WHERE organization_id = $1
  `;

  const values: SqlParam[] = [
    organizationId,
  ];

  let paramIndex = 2;

  if (searchParam) {
    const searchClause = `
      AND (
        first_name ILIKE $${paramIndex}
        OR middle_name ILIKE $${paramIndex}
        OR last_name ILIKE $${paramIndex}
        OR display_name ILIKE $${paramIndex}
        OR employee_number ILIKE $${paramIndex}
        OR professional_title ILIKE $${paramIndex}
      )
    `;

    sql += searchClause;
    countSql += searchClause;

    values.push(`%${searchParam}%`);

    paramIndex++;
  }

  if (employmentStatus) {
    const statusClause = `
      AND employment_status = $${paramIndex}
    `;

    sql += statusClause;
    countSql += statusClause;

    values.push(employmentStatus);

    paramIndex++;
  }

  sql += `
    ORDER BY created_at DESC
    LIMIT $${paramIndex}
    OFFSET $${paramIndex + 1}
  `;

  const [dataResult, countResult] =
    await Promise.all([
      query<StaffRow>(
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

export async function updateStaff(
  organizationId: string,
  authUserId: string,
  staffId: string,
  data: UpdateStaffDTO
): Promise<StaffRow | null> {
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
      STAFF_COLUMN_MAP[
        key as keyof UpdateStaffDTO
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
    return findStaffById(
      organizationId,
      staffId
    );
  }

  values.push(
    staffId,
    organizationId
  );

  const sql = `
    UPDATE hms.staff
    SET
      ${setClauses.join(', ')}
    WHERE id = $${paramIndex}
      AND organization_id = $${paramIndex + 1}
    RETURNING *;
  `;

  return transaction(async (client) => {
    const result = await client.query<StaffRow>(sql, values);
    const staff = result.rows[0];
    if (!staff) return null;
    await writeAuditEvent(client, {
      organizationId,
      authUserId,
      action: 'STAFF_UPDATED',
      entityType: 'staff',
      entityId: staff.id,
      newValues: { changedFields: Object.keys(data) },
    });
    return staff;
  });
}

/**
 * ============================================================
 * PHASE 5B — DEPARTMENT ASSIGNMENTS
 * ============================================================
 */

/**
 * Adds a department assignment.
 *
 * Important tenant check:
 *
 * staff.organization_id = organizationId
 *
 * AND
 *
 * department.facility_id → facilities.organization_id
 * = organizationId
 *
 * Therefore a staff member cannot be assigned to a
 * department belonging to another organization.
 */
export async function addDepartmentAssignment(
  organizationId: string,
  data: CreateStaffDepartmentAssignmentDTO
): Promise<StaffDepartmentAssignmentRow | null> {
  const sql = `
    INSERT INTO hms.staff_department_assignments (
      staff_id,
      department_id,
      job_title,
      is_primary,
      starts_at,
      ends_at,
      active
    )
    SELECT
      s.id,
      d.id,
      $3,
      COALESCE($4, false),
      $5,
      $6,
      COALESCE($7, true)
    FROM hms.staff s
    INNER JOIN hms.departments d
      ON d.id = $2
    INNER JOIN hms.facilities f
      ON f.id = d.facility_id
    WHERE s.id = $1
      AND s.organization_id = $8
      AND f.organization_id = $8
    RETURNING
      id,
      staff_id,
      department_id,
      job_title,
      is_primary,
      starts_at,
      ends_at,
      active,
      created_at;
  `;

  const values: SqlParam[] = [
    data.staff_id,
    data.department_id,
    data.job_title ?? null,
    data.is_primary ?? false,
    data.starts_at ?? null,
    data.ends_at ?? null,
    data.active ?? true,
    organizationId,
  ];

  const result =
    await query<StaffDepartmentAssignmentRow>(
      sql,
      values
    );

  return result.rows[0] ?? null;
}

/**
 * Gets all department assignments belonging to a Staff
 * member inside the authenticated organization.
 */
export async function getDepartmentAssignments(
  organizationId: string,
  staffId: string
): Promise<StaffDepartmentAssignmentRow[]> {
  const sql = `
    SELECT
      a.id,
      a.staff_id,
      a.department_id,
      a.job_title,
      a.is_primary,
      a.starts_at,
      a.ends_at,
      a.active,
      a.created_at
    FROM hms.staff_department_assignments a
    INNER JOIN hms.staff s
      ON s.id = a.staff_id
    INNER JOIN hms.departments d
      ON d.id = a.department_id
    INNER JOIN hms.facilities f
      ON f.id = d.facility_id
    WHERE a.staff_id = $1
      AND s.organization_id = $2
      AND f.organization_id = $2
    ORDER BY
      a.is_primary DESC,
      a.active DESC,
      a.starts_at DESC NULLS LAST,
      a.created_at DESC;
  `;

  const result =
    await query<StaffDepartmentAssignmentRow>(
      sql,
      [staffId, organizationId]
    );

  return result.rows;
}

/**
 * Updates one existing department assignment.
 *
 * The assignment must belong to:
 * - the requested staff member
 * - the authenticated organization
 *
 * If department_id is changed, the new department must
 * also belong to a facility in the same organization.
 */
export async function updateDepartmentAssignment(
  organizationId: string,
  staffId: string,
  assignmentId: string,
  data: UpdateStaffDepartmentAssignmentDTO
): Promise<StaffDepartmentAssignmentRow | null> {
  const setClauses: string[] = [];
  const values: SqlParam[] = [];
  let paramIndex = 1;

  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) {
      continue;
    }

    const dbColumn =
      DEPARTMENT_ASSIGNMENT_COLUMN_MAP[
        key as keyof UpdateStaffDepartmentAssignmentDTO
      ];

    if (!dbColumn) {
      continue;
    }

    setClauses.push(`${dbColumn} = $${paramIndex}`);
    values.push(value as SqlParam);
    paramIndex++;
  }

  // Nothing to update: return the existing assignment
  if (setClauses.length === 0) {
    const sql = `
      SELECT
        a.id,
        a.staff_id,
        a.department_id,
        a.job_title,
        a.is_primary,
        a.starts_at,
        a.ends_at,
        a.active,
        a.created_at
      FROM hms.staff_department_assignments a
      INNER JOIN hms.staff s
        ON s.id = a.staff_id
      INNER JOIN hms.departments d
        ON d.id = a.department_id
      INNER JOIN hms.facilities f
        ON f.id = d.facility_id
      WHERE a.id = $1
        AND a.staff_id = $2
        AND s.organization_id = $3
        AND f.organization_id = $3
      LIMIT 1;
    `;

    const result = await query<StaffDepartmentAssignmentRow>(
      sql,
      [assignmentId, staffId, organizationId]
    );

    return result.rows[0] ?? null;
  }

  const assignmentIdParam = paramIndex;
  values.push(assignmentId);

  const staffIdParam = paramIndex + 1;
  values.push(staffId);

  const organizationIdParam = paramIndex + 2;
  values.push(organizationId);

  /*
   * The target assignment must:
   * 1. Belong to the requested staff member.
   * 2. Belong to a staff member inside the authenticated organization.
   * 3. Belong to a department inside the authenticated organization.
   *
   * If department_id is being changed, the new department is
   * separately verified below.
   */
  let newDepartmentOwnershipClause = '';

  if (
    Object.prototype.hasOwnProperty.call(
      data,
      'department_id'
    )
  ) {
    const newDepartmentParam = 1 + Object.keys(
      data
    ).filter(
      (key) => data[key as keyof UpdateStaffDepartmentAssignmentDTO] !== undefined
    ).length;

    /*
     * department_id is the value assigned in the SET clause.
     * Since values are pushed in Object.entries order, find
     * its actual parameter number directly.
     */
    let departmentParamIndex: number | null = null;
    let currentIndex = 1;

    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) {
        continue;
      }

      if (key === 'department_id') {
        departmentParamIndex = currentIndex;
        break;
      }

      currentIndex++;
    }

    if (departmentParamIndex !== null) {
      newDepartmentOwnershipClause = `
        AND EXISTS (
          SELECT 1
          FROM hms.departments target_department
          INNER JOIN hms.facilities target_facility
            ON target_facility.id =
               target_department.facility_id
          WHERE target_department.id =
                $${departmentParamIndex}
            AND target_facility.organization_id =
                $${organizationIdParam}
        )
      `;
    }

    void newDepartmentParam;
  }

  const sql = `
    UPDATE hms.staff_department_assignments
    SET
      ${setClauses.join(', ')}
    WHERE id = $${assignmentIdParam}
      AND staff_id = $${staffIdParam}
      AND EXISTS (
        SELECT 1
        FROM hms.staff s
        WHERE s.id = hms.staff_department_assignments.staff_id
          AND s.organization_id = $${organizationIdParam}
      )
      AND EXISTS (
        SELECT 1
        FROM hms.departments d
        INNER JOIN hms.facilities f
          ON f.id = d.facility_id
        WHERE d.id = hms.staff_department_assignments.department_id
          AND f.organization_id = $${organizationIdParam}
      )
      ${newDepartmentOwnershipClause}
    RETURNING
      id,
      staff_id,
      department_id,
      job_title,
      is_primary,
      starts_at,
      ends_at,
      active,
      created_at;
  `;

  const result =
    await query<StaffDepartmentAssignmentRow>(
      sql,
      values
    );

  return result.rows[0] ?? null;
}

export async function getStaffActivity(
  organizationId: string,
  staffId: string
): Promise<Array<{ id: string; action: string; created_at: Date | string; old_values: Record<string, unknown> | null; new_values: Record<string, unknown> | null }>> {
  const result = await query<{
    id: string;
    action: string;
    created_at: Date | string;
    old_values: Record<string, unknown> | null;
    new_values: Record<string, unknown> | null;
  }>(`
    SELECT al.id, al.action, al.occurred_at AS created_at, al.old_values, al.new_values
    FROM hms.audit_logs al
    INNER JOIN hms.staff s ON s.id = al.entity_id
    WHERE s.id = $1
      AND s.organization_id = $2
      AND al.organization_id = $2
      AND (
        (al.entity_type = 'staff' AND al.entity_id = s.id)
        OR (
          al.entity_type = 'user_roles'
          AND EXISTS (
            SELECT 1 FROM hms.user_roles ur
            WHERE ur.id = al.entity_id AND ur.user_id = s.user_id
          )
        )
        OR (
          al.entity_type = 'staff_department_assignments'
          AND EXISTS (
            SELECT 1 FROM hms.staff_department_assignments assignment
            WHERE assignment.id = al.entity_id AND assignment.staff_id = s.id
          )
        )
      )
    ORDER BY al.occurred_at DESC, al.id DESC
    LIMIT 25
  `, [staffId, organizationId]);
  return result.rows;
}

export async function getStaffRoles(organizationId: string, staffId: string): Promise<Array<{ role_id: string; role_name: string; role_code: string; facility_id: string | null; department_id: string | null }>> {
  const result = await query<{
    role_id: string;
    role_name: string;
    role_code: string;
    facility_id: string | null;
    department_id: string | null;
  }>(`
    SELECT r.id AS role_id, r.name AS role_name, r.code AS role_code,
      ur.facility_id, ur.department_id
    FROM hms.staff s
    INNER JOIN hms.app_users u ON u.id = s.user_id
    INNER JOIN hms.user_roles ur ON ur.user_id = u.id
    INNER JOIN hms.roles r ON r.id = ur.role_id
    LEFT JOIN hms.facilities f ON f.id = ur.facility_id
    LEFT JOIN hms.departments d ON d.id = ur.department_id
    LEFT JOIN hms.facilities df ON df.id = d.facility_id
    WHERE s.id = $1 AND s.organization_id = $2
      AND u.status = 'active' AND ur.active = true AND r.active = true
      AND (ur.starts_at IS NULL OR ur.starts_at <= now())
      AND (ur.ends_at IS NULL OR ur.ends_at >= now())
      AND (r.organization_id = $2 OR r.organization_id IS NULL)
      AND (ur.facility_id IS NULL OR f.organization_id = $2)
      AND (ur.department_id IS NULL OR df.organization_id = $2)
    ORDER BY r.name, ur.id
  `, [staffId, organizationId]);
  return result.rows;
}
