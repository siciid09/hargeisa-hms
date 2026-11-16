import { query, transaction } from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import type {
  CreateDepartmentDTO,
  UpdateDepartmentDTO,
} from './department.types';

import type {
  DepartmentRow,
} from './department.mapper';

export interface DepartmentSearchResult {
  rows: DepartmentRow[];
  total: number;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createDepartment(
  organizationId: string,
  authUserId: string,
  data: CreateDepartmentDTO
): Promise<DepartmentRow> {
  const sql = `
    INSERT INTO hms.departments (
      facility_id,
      parent_department_id,
      code,
      name,
      department_type,
      description,
      active,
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
      $8
    )
    RETURNING
      id,
      facility_id,
      parent_department_id,
      code,
      name,
      department_type,
      description,
      active,
      metadata,
      created_at,
      updated_at;
  `;

  return transaction(async (client) => {
    const result = await client.query<DepartmentRow>(sql, [
        data.facilityId,
        data.parentDepartmentId ?? null,
        data.code,
        data.name,
        data.departmentType ?? null,
        data.description ?? null,
        data.active ?? true,
        data.metadata ?? {},
    ]);
    const department = result.rows[0];
    if (!department) throw new Error('Department record was not created.');
    await writeAuditEvent(client, {
      organizationId,
      authUserId,
      action: 'DEPARTMENT_CREATED',
      entityType: 'departments',
      entityId: department.id,
      newValues: { code: department.code, name: department.name, facilityId: department.facility_id },
    });
    return department;
  });
}

/**
 * ============================================================
 * FIND ONE
 * ============================================================
 *
 * organizationId is enforced through facilities.
 */

export async function findDepartmentById(
  departmentId: string,
  organizationId: string
): Promise<DepartmentRow | null> {
  const sql = `
    SELECT
      d.id,
      d.facility_id,
      d.parent_department_id,
      d.code,
      d.name,
      d.department_type,
      d.description,
      d.active,
      d.metadata,
      d.created_at,
      d.updated_at
    FROM hms.departments d
    INNER JOIN hms.facilities f
      ON f.id = d.facility_id
    WHERE
      d.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<DepartmentRow>(
      sql,
      [
        departmentId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * FIND FACILITY
 * ============================================================
 */

export async function findFacilityForOrganization(
  facilityId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.facilities
    WHERE
      id = $1
      AND organization_id = $2
      AND active = true
    LIMIT 1;
  `;

  const result =
    await query<{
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
 * ============================================================
 * FIND PARENT DEPARTMENT
 * ============================================================
 *
 * Ensures parent belongs to the same facility.
 */

export async function findParentDepartment(
  parentDepartmentId: string,
  facilityId: string
): Promise<DepartmentRow | null> {
  const sql = `
    SELECT
      id,
      facility_id,
      parent_department_id,
      code,
      name,
      department_type,
      description,
      active,
      metadata,
      created_at,
      updated_at
    FROM hms.departments
    WHERE
      id = $1
      AND facility_id = $2
    LIMIT 1;
  `;

  const result =
    await query<DepartmentRow>(
      sql,
      [
        parentDepartmentId,
        facilityId,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchDepartments(
  organizationId: string,
  facilityId?: string,
  parentDepartmentId?: string | null,
  departmentType?: string,
  active?: boolean,
  searchTerm?: string,
  limit: number = 20,
  offset: number = 0
): Promise<DepartmentSearchResult> {
  const sql = `
    SELECT
      d.id,
      d.facility_id,
      d.parent_department_id,
      d.code,
      d.name,
      d.department_type,
      d.description,
      d.active,
      d.metadata,
      d.created_at,
      d.updated_at,
      COUNT(*) OVER() AS total_count
    FROM hms.departments d
    INNER JOIN hms.facilities f
      ON f.id = d.facility_id
    WHERE
      f.organization_id = $1

      AND (
        $2::uuid IS NULL
        OR d.facility_id = $2
      )

      AND (
        $3::uuid IS NULL
        OR d.parent_department_id = $3
      )

      AND (
        $4::text IS NULL
        OR d.department_type = $4
      )

      AND (
        $5::boolean IS NULL
        OR d.active = $5
      )

      AND (
        $6::text IS NULL
        OR d.code ILIKE '%' || $6 || '%'
        OR d.name ILIKE '%' || $6 || '%'
        OR d.department_type ILIKE '%' || $6 || '%'
        OR d.description ILIKE '%' || $6 || '%'
      )

    ORDER BY
      d.name ASC,
      d.created_at DESC

    LIMIT $7
    OFFSET $8;
  `;

  const result =
    await query<
      DepartmentRow & {
        total_count: string | number;
      }
    >(
      sql,
      [
        organizationId,
        facilityId ?? null,
        parentDepartmentId ?? null,
        departmentType ?? null,
        active ?? null,
        searchTerm ?? null,
        limit,
        offset,
      ]
    );

  const total =
    result.rows.length > 0
      ? Number(
          result.rows[0].total_count
        )
      : 0;

  return {
    rows: result.rows.map(
      ({
        total_count: _totalCount,
        ...row
      }) => row
    ),
    total,
  };
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateDepartment(
  departmentId: string,
  organizationId: string,
  authUserId: string,
  data: UpdateDepartmentDTO
): Promise<DepartmentRow | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  let parameterIndex = 1;

  if (
    data.parentDepartmentId !== undefined
  ) {
    fields.push(
      `parent_department_id = $${parameterIndex}`
    );
    values.push(
      data.parentDepartmentId
    );
    parameterIndex++;
  }

  if (data.code !== undefined) {
    fields.push(
      `code = $${parameterIndex}`
    );
    values.push(data.code);
    parameterIndex++;
  }

  if (data.name !== undefined) {
    fields.push(
      `name = $${parameterIndex}`
    );
    values.push(data.name);
    parameterIndex++;
  }

  if (
    data.departmentType !== undefined
  ) {
    fields.push(
      `department_type = $${parameterIndex}`
    );
    values.push(
      data.departmentType
    );
    parameterIndex++;
  }

  if (
    data.description !== undefined
  ) {
    fields.push(
      `description = $${parameterIndex}`
    );
    values.push(
      data.description
    );
    parameterIndex++;
  }

  if (data.active !== undefined) {
    fields.push(
      `active = $${parameterIndex}`
    );
    values.push(data.active);
    parameterIndex++;
  }

  if (data.metadata !== undefined) {
    fields.push(
      `metadata = $${parameterIndex}`
    );
    values.push(data.metadata);
    parameterIndex++;
  }

  /**
   * Nothing to update.
   */
  if (fields.length === 0) {
    return findDepartmentById(
      departmentId,
      organizationId
    );
  }

  const departmentIdParameter =
    parameterIndex;

  values.push(departmentId);
  parameterIndex++;

  const organizationIdParameter =
    parameterIndex;

  values.push(organizationId);

  const sql = `
    UPDATE hms.departments d
    SET
      ${fields.join(', ')},
      updated_at = now()
    FROM hms.facilities f
    WHERE
      d.id = $${departmentIdParameter}
      AND d.facility_id = f.id
      AND f.organization_id = $${organizationIdParameter}
    RETURNING
      d.id,
      d.facility_id,
      d.parent_department_id,
      d.code,
      d.name,
      d.department_type,
      d.description,
      d.active,
      d.metadata,
      d.created_at,
      d.updated_at;
  `;

  return transaction(async (client) => {
    const result = await client.query<DepartmentRow>(sql, values);
    const department = result.rows[0];
    if (!department) return null;
    await writeAuditEvent(client, {
      organizationId,
      authUserId,
      action: 'DEPARTMENT_UPDATED',
      entityType: 'departments',
      entityId: department.id,
      newValues: { changedFields: Object.keys(data) },
    });
    return department;
  });
}

/**
 * ============================================================
 * CHECK CHILD DEPARTMENTS
 * ============================================================
 */

export async function hasChildDepartments(
  departmentId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.departments
    WHERE
      parent_department_id = $1
    LIMIT 1;
  `;

  const result =
    await query<{
      "?column?": number;
    }>(
      sql,
      [departmentId]
    );

  return result.rows.length > 0;
}
