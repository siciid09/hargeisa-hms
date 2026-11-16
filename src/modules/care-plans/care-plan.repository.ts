import { query } from '@/lib/database';

import type {
  CreateCarePlanDTO,
  UpdateCarePlanDTO,
} from './care-plan.types';

import type {
  CarePlanRow,
} from './care-plan.mapper';

export interface CarePlanSearchResult {
  rows: CarePlanRow[];
  total: number;
}

export interface CarePlanScopeRow {
  patient_id: string;
  encounter_id: string | null;
  author_staff_id: string | null;
  organization_id: string;
}

const carePlanSelect = `
  SELECT
    cp.id,
    cp.patient_id,
    cp.encounter_id,
    cp.title,
    cp.description,
    cp.status,
    cp.intent,
    cp.starts_at,
    cp.ends_at,
    cp.author_staff_id,
    cp.metadata,
    cp.created_at,
    cp.updated_at
`;

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ "?column?": number }>(
      `
        SELECT 1
        FROM hms.patients
        WHERE
          id = $1
          AND organization_id = $2
        LIMIT 1;
      `,
      [
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function encounterBelongsToPatient(
  encounterId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ "?column?": number }>(
      `
        SELECT 1
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE
          e.id = $1
          AND e.patient_id = $2
          AND f.organization_id = $3
        LIMIT 1;
      `,
      [
        encounterId,
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ "?column?": number }>(
      `
        SELECT 1
        FROM hms.staff
        WHERE
          id = $1
          AND organization_id = $2
        LIMIT 1;
      `,
      [
        staffId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function findCarePlanById(
  carePlanId: string,
  organizationId: string
): Promise<CarePlanRow | null> {
  const result =
    await query<CarePlanRow>(
      `
        ${carePlanSelect}
        FROM hms.care_plans cp
        INNER JOIN hms.patients p
          ON p.id = cp.patient_id
        WHERE
          cp.id = $1
          AND p.organization_id = $2
        LIMIT 1;
      `,
      [
        carePlanId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findCarePlanScope(
  carePlanId: string,
  organizationId: string
): Promise<CarePlanScopeRow | null> {
  const result =
    await query<CarePlanScopeRow>(
      `
        SELECT
          cp.patient_id,
          cp.encounter_id,
          cp.author_staff_id,
          p.organization_id
        FROM hms.care_plans cp
        INNER JOIN hms.patients p
          ON p.id = cp.patient_id
        WHERE
          cp.id = $1
          AND p.organization_id = $2
        LIMIT 1;
      `,
      [
        carePlanId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function createCarePlan(
  data: CreateCarePlanDTO
): Promise<CarePlanRow> {
  const result =
    await query<CarePlanRow>(
      `
        INSERT INTO hms.care_plans (
          patient_id,
          encounter_id,
          title,
          description,
          status,
          intent,
          starts_at,
          ends_at,
          author_staff_id,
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
          $10
        )
        RETURNING
          id,
          patient_id,
          encounter_id,
          title,
          description,
          status,
          intent,
          starts_at,
          ends_at,
          author_staff_id,
          metadata,
          created_at,
          updated_at;
      `,
      [
        data.patientId,
        data.encounterId ?? null,
        data.title,
        data.description ?? null,
        data.status ?? 'active',
        data.intent ?? null,
        data.startsAt ?? null,
        data.endsAt ?? null,
        data.authorStaffId ?? null,
        data.metadata ?? {},
      ]
    );

  return result.rows[0];
}

export async function searchCarePlans(
  organizationId: string,
  options: {
    patientId?: string;
    encounterId?: string;
    authorStaffId?: string;
    status?: string;
    intent?: string;
    startsFrom?: string;
    startsTo?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<CarePlanSearchResult> {
  const result =
    await query<
      CarePlanRow & {
        total_count:
          | string
          | number;
      }
    >(
      `
        ${carePlanSelect},
        COUNT(*) OVER() AS total_count
        FROM hms.care_plans cp
        INNER JOIN hms.patients p
          ON p.id = cp.patient_id
        WHERE
          p.organization_id = $1

          AND (
            $2::uuid IS NULL
            OR cp.patient_id = $2::uuid
          )

          AND (
            $3::uuid IS NULL
            OR cp.encounter_id = $3::uuid
          )

          AND (
            $4::uuid IS NULL
            OR cp.author_staff_id = $4::uuid
          )

          AND (
            $5::text IS NULL
            OR cp.status = $5
          )

          AND (
            $6::text IS NULL
            OR cp.intent = $6
          )

          AND (
            $7::timestamptz IS NULL
            OR cp.starts_at >= $7::timestamptz
          )

          AND (
            $8::timestamptz IS NULL
            OR cp.starts_at <= $8::timestamptz
          )

          AND (
            $9::text IS NULL
            OR cp.title ILIKE '%' || $9 || '%'
            OR cp.description ILIKE '%' || $9 || '%'
            OR cp.intent ILIKE '%' || $9 || '%'
          )

        ORDER BY
          COALESCE(
            cp.starts_at,
            cp.created_at
          ) DESC,
          cp.id DESC

        LIMIT $10
        OFFSET $11;
      `,
      [
        organizationId,
        options.patientId ?? null,
        options.encounterId ?? null,
        options.authorStaffId ?? null,
        options.status ?? null,
        options.intent ?? null,
        options.startsFrom ?? null,
        options.startsTo ?? null,
        options.q ?? null,
        options.limit,
        options.offset,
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

export async function updateCarePlan(
  carePlanId: string,
  organizationId: string,
  data: UpdateCarePlanDTO
): Promise<CarePlanRow | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  let index = 1;

  if (
    data.encounterId !== undefined
  ) {
    fields.push(
      `encounter_id = $${index}`
    );
    values.push(
      data.encounterId
    );
    index++;
  }

  if (
    data.title !== undefined
  ) {
    fields.push(
      `title = $${index}`
    );
    values.push(
      data.title
    );
    index++;
  }

  if (
    data.description !== undefined
  ) {
    fields.push(
      `description = $${index}`
    );
    values.push(
      data.description
    );
    index++;
  }

  if (
    data.status !== undefined
  ) {
    fields.push(
      `status = $${index}`
    );
    values.push(
      data.status
    );
    index++;
  }

  if (
    data.intent !== undefined
  ) {
    fields.push(
      `intent = $${index}`
    );
    values.push(
      data.intent
    );
    index++;
  }

  if (
    data.startsAt !== undefined
  ) {
    fields.push(
      `starts_at = $${index}`
    );
    values.push(
      data.startsAt
    );
    index++;
  }

  if (
    data.endsAt !== undefined
  ) {
    fields.push(
      `ends_at = $${index}`
    );
    values.push(
      data.endsAt
    );
    index++;
  }

  if (
    data.authorStaffId !== undefined
  ) {
    fields.push(
      `author_staff_id = $${index}`
    );
    values.push(
      data.authorStaffId
    );
    index++;
  }

  if (
    data.metadata !== undefined
  ) {
    fields.push(
      `metadata = $${index}`
    );
    values.push(
      data.metadata
    );
    index++;
  }

  if (
    fields.length === 0
  ) {
    return findCarePlanById(
      carePlanId,
      organizationId
    );
  }

  fields.push(
    'updated_at = now()'
  );

  const carePlanIdIndex =
    index;

  values.push(
    carePlanId
  );

  index++;

  const organizationIdIndex =
    index;

  values.push(
    organizationId
  );

  const result =
    await query<CarePlanRow>(
      `
        UPDATE hms.care_plans cp
        SET
          ${fields.join(', ')}
        FROM hms.patients p
        WHERE
          cp.id = $${carePlanIdIndex}
          AND cp.patient_id = p.id
          AND p.organization_id = $${organizationIdIndex}
        RETURNING
          cp.id,
          cp.patient_id,
          cp.encounter_id,
          cp.title,
          cp.description,
          cp.status,
          cp.intent,
          cp.starts_at,
          cp.ends_at,
          cp.author_staff_id,
          cp.metadata,
          cp.created_at,
          cp.updated_at;
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteCarePlan(
  carePlanId: string,
  organizationId: string
): Promise<CarePlanRow | null> {
  const result =
    await query<CarePlanRow>(
      `
        DELETE FROM hms.care_plans cp
        USING hms.patients p
        WHERE
          cp.id = $1
          AND cp.patient_id = p.id
          AND p.organization_id = $2
        RETURNING
          cp.id,
          cp.patient_id,
          cp.encounter_id,
          cp.title,
          cp.description,
          cp.status,
          cp.intent,
          cp.starts_at,
          cp.ends_at,
          cp.author_staff_id,
          cp.metadata,
          cp.created_at,
          cp.updated_at;
      `,
      [
        carePlanId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}