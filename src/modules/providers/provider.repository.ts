import { query } from '@/lib/database';
import type { ProviderRow } from './provider.types';

type SqlValue = string | number | null;

function providerWhere(
  organizationId: string,
  filters: { q?: string; departmentId?: string; facilityId?: string; employmentStatus?: string }
) {
  const values: SqlValue[] = [organizationId];
  const clauses = [
    's.organization_id = $1',
    "(NULLIF(BTRIM(s.professional_title), '') IS NOT NULL OR NULLIF(BTRIM(s.license_number), '') IS NOT NULL)",
  ];

  if (filters.q) {
    values.push(`%${filters.q}%`);
    const i = values.length;
    clauses.push(`(
      s.first_name ILIKE $${i} OR s.middle_name ILIKE $${i} OR s.last_name ILIKE $${i}
      OR s.display_name ILIKE $${i} OR s.employee_number ILIKE $${i}
      OR s.professional_title ILIKE $${i} OR s.license_number ILIKE $${i}
      OR EXISTS (
        SELECT 1 FROM hms.staff_department_assignments sa
        JOIN hms.departments sd ON sd.id = sa.department_id
        JOIN hms.facilities sf ON sf.id = sd.facility_id
        WHERE sa.staff_id = s.id AND sf.organization_id = s.organization_id
          AND sa.active = true AND (sd.name ILIKE $${i} OR sa.job_title ILIKE $${i})
      )
    )`);
  }

  if (filters.departmentId) {
    values.push(filters.departmentId);
    const i = values.length;
    clauses.push(`EXISTS (
      SELECT 1 FROM hms.staff_department_assignments da
      JOIN hms.departments d ON d.id = da.department_id
      JOIN hms.facilities f ON f.id = d.facility_id
      WHERE da.staff_id = s.id AND d.id = $${i} AND f.organization_id = s.organization_id
        AND da.active = true
    )`);
  }

  if (filters.facilityId) {
    values.push(filters.facilityId);
    const i = values.length;
    clauses.push(`EXISTS (
      SELECT 1 FROM hms.staff_department_assignments da
      JOIN hms.departments d ON d.id = da.department_id
      JOIN hms.facilities f ON f.id = d.facility_id
      WHERE da.staff_id = s.id AND f.id = $${i} AND f.organization_id = s.organization_id
        AND da.active = true
      UNION ALL
      SELECT 1 FROM hms.provider_schedules ps
      JOIN hms.locations l ON l.id = ps.location_id
      JOIN hms.facilities f ON f.id = l.facility_id
      WHERE ps.staff_id = s.id AND f.id = $${i} AND f.organization_id = s.organization_id
        AND ps.active = true
    )`);
  }

  if (filters.employmentStatus) {
    values.push(filters.employmentStatus);
    clauses.push(`s.employment_status = $${values.length}`);
  }

  return { where: clauses.join('\n AND '), values };
}

const providerSelect = `
  SELECT
    s.id, s.organization_id, s.employee_number, s.first_name, s.middle_name,
    s.last_name, s.display_name, s.phone, s.email, s.employment_status,
    s.professional_title, s.license_number, s.license_expiry_date,
    COALESCE(dept.departments, '[]'::jsonb) AS departments,
    NULL::int AS schedule_count,
    s.created_at, s.updated_at
  FROM hms.staff s
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object(
      'id', d.id, 'name', d.name, 'jobTitle', a.job_title,
      'isPrimary', a.is_primary, 'facilityId', f.id, 'facilityName', f.name
    ) ORDER BY a.is_primary DESC, d.name) AS departments
    FROM hms.staff_department_assignments a
    JOIN hms.departments d ON d.id = a.department_id
    JOIN hms.facilities f ON f.id = d.facility_id
    WHERE a.staff_id = s.id AND a.active = true AND f.organization_id = s.organization_id
  ) dept ON true
`;

export async function searchProviders(
  organizationId: string,
  filters: { q?: string; departmentId?: string; facilityId?: string; employmentStatus?: string },
  limit: number,
  offset: number
): Promise<{ rows: ProviderRow[]; total: number }> {
  const { where, values } = providerWhere(organizationId, filters);
  const [data, count] = await Promise.all([
    query<ProviderRow>(`${providerSelect} WHERE ${where} ORDER BY s.last_name NULLS LAST, s.first_name, s.id LIMIT $${values.length + 1} OFFSET $${values.length + 2}`, [...values, limit, offset]),
    query<{ count: string }>(`SELECT COUNT(*)::bigint AS count FROM hms.staff s WHERE ${where}`, values),
  ]);
  return { rows: data.rows, total: Number(count.rows[0]?.count ?? 0) };
}

export async function findProvider(organizationId: string, providerId: string): Promise<ProviderRow | null> {
  const result = await query<ProviderRow>(`${providerSelect}
    WHERE s.id = $1 AND s.organization_id = $2
      AND (NULLIF(BTRIM(s.professional_title), '') IS NOT NULL OR NULLIF(BTRIM(s.license_number), '') IS NOT NULL)
    LIMIT 1`, [providerId, organizationId]);
  return result.rows[0] ?? null;
}

export async function departmentBelongsToOrganization(departmentId: string, organizationId: string): Promise<boolean> {
  const result = await query(`SELECT 1 FROM hms.departments d JOIN hms.facilities f ON f.id=d.facility_id WHERE d.id=$1 AND f.organization_id=$2 LIMIT 1`, [departmentId, organizationId]);
  return result.rows.length > 0;
}

export async function facilityBelongsToOrganization(facilityId: string, organizationId: string): Promise<boolean> {
  const result = await query(`SELECT 1 FROM hms.facilities WHERE id=$1 AND organization_id=$2 LIMIT 1`, [facilityId, organizationId]);
  return result.rows.length > 0;
}

export async function getProviderFilters(organizationId: string) {
  const [statuses, departments, facilities] = await Promise.all([
    query<{ employment_status: string }>(`
      SELECT DISTINCT employment_status FROM hms.staff
      WHERE organization_id = $1
        AND (NULLIF(BTRIM(professional_title), '') IS NOT NULL OR NULLIF(BTRIM(license_number), '') IS NOT NULL)
      ORDER BY employment_status
    `, [organizationId]),
    query<{ id: string; name: string }>(`
      SELECT scoped.id, scoped.name FROM (
        SELECT DISTINCT d.id, d.name
        FROM hms.staff_department_assignments a
        JOIN hms.staff s ON s.id = a.staff_id
        JOIN hms.departments d ON d.id = a.department_id
        JOIN hms.facilities f ON f.id = d.facility_id
        WHERE s.organization_id = $1 AND f.organization_id = $1 AND a.active = true
          AND (NULLIF(BTRIM(s.professional_title), '') IS NOT NULL OR NULLIF(BTRIM(s.license_number), '') IS NOT NULL)
        UNION
        SELECT DISTINCT d.id, d.name
        FROM hms.provider_schedules ps
        JOIN hms.staff s ON s.id = ps.staff_id
        JOIN hms.departments d ON d.id = ps.department_id
        JOIN hms.facilities f ON f.id = d.facility_id
        WHERE s.organization_id = $1 AND f.organization_id = $1 AND ps.active = true
          AND (NULLIF(BTRIM(s.professional_title), '') IS NOT NULL OR NULLIF(BTRIM(s.license_number), '') IS NOT NULL)
      ) scoped ORDER BY scoped.name
    `, [organizationId]),
    query<{ id: string; name: string }>(`
      SELECT scoped.id, scoped.name FROM (
        SELECT DISTINCT f.id, f.name
        FROM hms.staff_department_assignments a
        JOIN hms.staff s ON s.id = a.staff_id
        JOIN hms.departments d ON d.id = a.department_id
        JOIN hms.facilities f ON f.id = d.facility_id
        WHERE s.organization_id = $1 AND f.organization_id = $1 AND a.active = true
          AND (NULLIF(BTRIM(s.professional_title), '') IS NOT NULL OR NULLIF(BTRIM(s.license_number), '') IS NOT NULL)
        UNION
        SELECT DISTINCT f.id, f.name
        FROM hms.provider_schedules ps
        JOIN hms.staff s ON s.id = ps.staff_id
        JOIN hms.locations l ON l.id = ps.location_id
        JOIN hms.facilities f ON f.id = l.facility_id
        WHERE s.organization_id = $1 AND f.organization_id = $1 AND ps.active = true
          AND (NULLIF(BTRIM(s.professional_title), '') IS NOT NULL OR NULLIF(BTRIM(s.license_number), '') IS NOT NULL)
      ) scoped ORDER BY scoped.name
    `, [organizationId]),
  ]);
  return {
    employmentStatuses: statuses.rows.map((row) => row.employment_status),
    departments: departments.rows,
    facilities: facilities.rows,
  };
}
