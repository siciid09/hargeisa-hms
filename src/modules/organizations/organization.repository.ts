import { query, transaction } from '@/lib/database';

import type {
  CreateOrganizationDTO,
  UpdateOrganizationDTO,
} from './organization.types';

import type {
  OrganizationRow,
} from './organization.mapper';

export interface OrganizationSearchResult {
  rows: OrganizationRow[];
  total: number;
}

export async function createOrganization(
  data: CreateOrganizationDTO
): Promise<OrganizationRow> {
  const sql = `
    INSERT INTO hms.organizations (
      parent_organization_id,
      name,
      legal_name,
      organization_type,
      registration_number,
      tax_number,
      phone,
      email,
      website,
      timezone,
      default_currency,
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
      $8,
      $9,
      $10,
      $11,
      $12,
      $13
    )
    RETURNING
      id,
      parent_organization_id,
      name,
      legal_name,
      organization_type,
      registration_number,
      tax_number,
      phone,
      email,
      website,
      timezone,
      default_currency,
      active,
      metadata,
      created_at,
      updated_at;
  `;

  return transaction(async (client) => {
    const result = await client.query<OrganizationRow>(
      sql,
      [
        data.parentOrganizationId ?? null,
        data.name,
        data.legalName ?? null,
        data.organizationType ?? 'hospital',
        data.registrationNumber ?? null,
        data.taxNumber ?? null,
        data.phone ?? null,
        data.email ?? null,
        data.website ?? null,
        data.timezone ?? 'Africa/Mogadishu',
        (
          data.defaultCurrency ?? 'USD'
        ).toUpperCase(),
        data.active ?? true,
        data.metadata ?? {},
      ]
    );

    const organization = result.rows[0];

    // The existing unique constraint treats NULL facility IDs as distinct.
    // Serialize provisioning for this organization/key so retries cannot
    // create duplicate organization-level rows.
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
      [organization.id, 'MRN']
    );

    const existingSequence = await client.query(
      `
        SELECT 1
        FROM hms.number_sequences
        WHERE organization_id = $1
          AND facility_id IS NULL
          AND sequence_key = 'MRN'
        LIMIT 1
      `,
      [organization.id]
    );

    if (existingSequence.rows.length === 0) {
      await client.query(
        `
          INSERT INTO hms.number_sequences (
            organization_id,
            facility_id,
            sequence_key,
            prefix,
            next_value,
            padding,
            reset_period,
            last_reset_at
          )
          VALUES ($1, NULL, 'MRN', 'MRN-', 2, 6, 'never', NULL)
          ON CONFLICT (organization_id, facility_id, sequence_key) DO NOTHING
        `,
        [organization.id]
      );
    }

    return organization;
  });
}

export async function findOrganizationById(
  organizationId: string
): Promise<OrganizationRow | null> {
  const sql = `
    SELECT
      id,
      parent_organization_id,
      name,
      legal_name,
      organization_type,
      registration_number,
      tax_number,
      phone,
      email,
      website,
      timezone,
      default_currency,
      active,
      metadata,
      created_at,
      updated_at
    FROM hms.organizations
    WHERE id = $1
    LIMIT 1;
  `;

  const result =
    await query<OrganizationRow>(
      sql,
      [organizationId]
    );

  return result.rows[0] ?? null;
}

export async function searchOrganizations(
  organizationId: string,
  searchTerm?: string,
  organizationType?: string,
  active?: boolean,
  limit: number = 20,
  offset: number = 0
): Promise<OrganizationSearchResult> {
  const sql = `
    WITH filtered AS (
      SELECT
        id,
        parent_organization_id,
        name,
        legal_name,
        organization_type,
        registration_number,
        tax_number,
        phone,
        email,
        website,
        timezone,
        default_currency,
        active,
        metadata,
        created_at,
        updated_at
      FROM hms.organizations
      WHERE
        id = $1::uuid
        AND (
          $2::text IS NULL
          OR name ILIKE '%' || $2 || '%'
          OR legal_name ILIKE '%' || $2 || '%'
          OR registration_number ILIKE '%' || $2 || '%'
          OR tax_number ILIKE '%' || $2 || '%'
        )
        AND (
          $3::text IS NULL
          OR organization_type = $3
        )
        AND (
          $4::boolean IS NULL
          OR active = $4
        )
    )
    SELECT
      *,
      COUNT(*) OVER() AS total_count
    FROM filtered
    ORDER BY
      name ASC,
      created_at DESC
    LIMIT $5
    OFFSET $6;
  `;

  const result =
    await query<
      OrganizationRow & {
        total_count: string | number;
      }
    >(
      sql,
      [
        organizationId,
        searchTerm ?? null,
        organizationType ?? null,
        active ?? null,
        limit,
        offset,
      ]
    );

  const total =
    result.rows.length > 0
      ? Number(result.rows[0].total_count)
      : 0;

  return {
    rows: result.rows.map((row) => {
      const { total_count, ...organization } = row;
      void total_count;
      return organization;
    }),
    total,
  };
}

export async function updateOrganization(
  organizationId: string,
  authenticatedUserId: string,
  data: UpdateOrganizationDTO
): Promise<OrganizationRow | null> {
  const columnMap: Partial<Record<keyof UpdateOrganizationDTO, string>> = {
    name: 'name',
    legalName: 'legal_name',
    registrationNumber: 'registration_number',
    taxNumber: 'tax_number',
    phone: 'phone',
    email: 'email',
    website: 'website',
    timezone: 'timezone',
    defaultCurrency: 'default_currency',
  };

  return transaction(async (client) => {
    const beforeResult = await client.query<OrganizationRow>(
      `
        SELECT id, parent_organization_id, name, legal_name, organization_type,
               registration_number, tax_number, phone, email, website,
               timezone, default_currency, active, metadata, created_at, updated_at
        FROM hms.organizations
        WHERE id = $1
        FOR UPDATE
      `,
      [organizationId]
    );
    const before = beforeResult.rows[0];
    if (!before) return null;

    const assignments: string[] = [];
    const values: unknown[] = [];
    const changedFields: string[] = [];
    let parameterIndex = 1;

    for (const [key, column] of Object.entries(columnMap)) {
      const value = data[key as keyof UpdateOrganizationDTO];
      if (value === undefined) continue;

      assignments.push(`${column} = $${parameterIndex++}`);
      values.push(key === 'defaultCurrency' && typeof value === 'string' ? value.toUpperCase() : value);
      changedFields.push(key);
    }

    if (assignments.length === 0) return before;

    values.push(organizationId);
    const updatedResult = await client.query<OrganizationRow>(
      `
        UPDATE hms.organizations
        SET ${assignments.join(', ')}, updated_at = now()
        WHERE id = $${parameterIndex}
        RETURNING id, parent_organization_id, name, legal_name, organization_type,
                  registration_number, tax_number, phone, email, website,
                  timezone, default_currency, active, metadata, created_at, updated_at
      `,
      values
    );
    const updated = updatedResult.rows[0];
    if (!updated) return null;

    const userResult = await client.query<{ id: string }>(
      `
        SELECT u.id
        FROM hms.app_users u
        INNER JOIN hms.staff s ON s.user_id = u.id
        WHERE u.auth_user_id = $1
          AND u.status = 'active'
          AND s.organization_id = $2
        LIMIT 1
      `,
      [authenticatedUserId, organizationId]
    );
    const appUserId = userResult.rows[0]?.id;
    if (!appUserId) {
      throw new Error('Authenticated HMS user could not be resolved for organization audit logging.');
    }

    await client.query(
      `
        INSERT INTO hms.audit_logs (
          organization_id, user_id, action, entity_type, entity_id,
          old_values, new_values
        )
        VALUES ($1, $2, 'UPDATE', 'organizations', $3, NULL, $4::jsonb)
      `,
      [organizationId, appUserId, organizationId, JSON.stringify({ changedFields })]
    );

    return updated;
  });
}

export async function hasChildOrganizations(
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.organizations
    WHERE parent_organization_id = $1
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [organizationId]
    );

  return result.rows.length > 0;
}

export async function countFacilities(
  organizationId: string
): Promise<number> {
  const sql = `
    SELECT COUNT(*)::int AS count
    FROM hms.facilities
    WHERE organization_id = $1;
  `;

  const result =
    await query<{ count: number }>(
      sql,
      [organizationId]
    );

  return Number(
    result.rows[0]?.count ?? 0
  );
}
