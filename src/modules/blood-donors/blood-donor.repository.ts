import { query } from '@/lib/database';

import type {
  BloodDonorRow,
} from './blood-donor.types';

import type {
  CreateBloodDonorInput,
  SearchBloodDonorsInput,
  UpdateBloodDonorInput,
} from './blood-donor.validation';

/**
 * ============================================================
 * FIND BY ID
 * ============================================================
 */

export async function findBloodDonorById(
  organizationId: string,
  bloodDonorId: string
): Promise<BloodDonorRow | null> {
  const sql = `
    SELECT
      bd.*
    FROM hms.blood_donors bd
    WHERE bd.id = $1
      AND bd.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<BloodDonorRow>(
      sql,
      [
        bloodDonorId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * FIND BY DONOR NUMBER
 * ============================================================
 */

export async function findBloodDonorByDonorNumber(
  organizationId: string,
  donorNumber: string
): Promise<BloodDonorRow | null> {
  const sql = `
    SELECT
      bd.*
    FROM hms.blood_donors bd
    WHERE bd.organization_id = $1
      AND bd.donor_number = $2
    LIMIT 1;
  `;

  const result =
    await query<BloodDonorRow>(
      sql,
      [
        organizationId,
        donorNumber,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createBloodDonor(
  organizationId: string,
  data: CreateBloodDonorInput
): Promise<BloodDonorRow> {
  const sql = `
    INSERT INTO hms.blood_donors (
      organization_id,
      donor_number,
      full_name,
      sex_at_birth,
      date_of_birth,
      blood_group,
      rhesus_factor,
      phone,
      address,
      eligibility_status,
      last_donation_at,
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
      COALESCE(
        $12::jsonb,
        '{}'::jsonb
      )
    )
    RETURNING *;
  `;

  const result =
    await query<BloodDonorRow>(
      sql,
      [
        organizationId,
        data.donorNumber,
        data.fullName,
        data.sexAtBirth ?? null,
        data.dateOfBirth ?? null,
        data.bloodGroup ?? null,
        data.rhesusFactor ?? null,
        data.phone ?? null,
        data.address ?? null,
        data.eligibilityStatus ??
          null,
        data.lastDonationAt ?? null,
        data.metadata
          ? JSON.stringify(
              data.metadata
            )
          : null,
      ]
    );

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateBloodDonor(
  organizationId: string,
  bloodDonorId: string,
  data: UpdateBloodDonorInput
): Promise<BloodDonorRow | null> {
  const sql = `
    UPDATE hms.blood_donors
    SET
      donor_number =
        COALESCE(
          $3,
          donor_number
        ),

      full_name =
        COALESCE(
          $4,
          full_name
        ),

      sex_at_birth =
        CASE
          WHEN $5::boolean
            THEN $6::text
          ELSE sex_at_birth
        END,

      date_of_birth =
        CASE
          WHEN $7::boolean
            THEN $8::date
          ELSE date_of_birth
        END,

      blood_group =
        CASE
          WHEN $9::boolean
            THEN $10::text
          ELSE blood_group
        END,

      rhesus_factor =
        CASE
          WHEN $11::boolean
            THEN $12::text
          ELSE rhesus_factor
        END,

      phone =
        CASE
          WHEN $13::boolean
            THEN $14::text
          ELSE phone
        END,

      address =
        CASE
          WHEN $15::boolean
            THEN $16::text
          ELSE address
        END,

      eligibility_status =
        CASE
          WHEN $17::boolean
            THEN $18::text
          ELSE eligibility_status
        END,

      last_donation_at =
        CASE
          WHEN $19::boolean
            THEN $20::timestamptz
          ELSE last_donation_at
        END,

      metadata =
        CASE
          WHEN $21::boolean
            THEN COALESCE(
              $22::jsonb,
              '{}'::jsonb
            )
          ELSE metadata
        END

    WHERE id = $1
      AND organization_id = $2

    RETURNING *;
  `;

  const result =
    await query<BloodDonorRow>(
      sql,
      [
        bloodDonorId,
        organizationId,

        data.donorNumber ?? null,

        data.fullName ?? null,

        data.sexAtBirth !==
          undefined,
        data.sexAtBirth ?? null,

        data.dateOfBirth !==
          undefined,
        data.dateOfBirth ?? null,

        data.bloodGroup !==
          undefined,
        data.bloodGroup ?? null,

        data.rhesusFactor !==
          undefined,
        data.rhesusFactor ?? null,

        data.phone !==
          undefined,
        data.phone ?? null,

        data.address !==
          undefined,
        data.address ?? null,

        data.eligibilityStatus !==
          undefined,
        data.eligibilityStatus ??
          null,

        data.lastDonationAt !==
          undefined,
        data.lastDonationAt ?? null,

        data.metadata !==
          undefined,
        data.metadata
          ? JSON.stringify(
              data.metadata
            )
          : null,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchBloodDonors(
  organizationId: string,
  input: SearchBloodDonorsInput
): Promise<{
  items: BloodDonorRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'bd.organization_id = $1',
  ];

  const params: Array<
    string | number
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.donorNumber) {
    where.push(
      `bd.donor_number ILIKE $${index}`
    );

    params.push(
      `%${input.donorNumber}%`
    );

    index += 1;
  }

  if (input.fullName) {
    where.push(
      `bd.full_name ILIKE $${index}`
    );

    params.push(
      `%${input.fullName}%`
    );

    index += 1;
  }

  if (input.bloodGroup) {
    where.push(
      `bd.blood_group ILIKE $${index}`
    );

    params.push(
      `%${input.bloodGroup}%`
    );

    index += 1;
  }

  if (input.rhesusFactor) {
    where.push(
      `bd.rhesus_factor ILIKE $${index}`
    );

    params.push(
      `%${input.rhesusFactor}%`
    );

    index += 1;
  }

  if (input.eligibilityStatus) {
    where.push(
      `bd.eligibility_status ILIKE $${index}`
    );

    params.push(
      `%${input.eligibilityStatus}%`
    );

    index += 1;
  }

  if (input.phone) {
    where.push(
      `bd.phone ILIKE $${index}`
    );

    params.push(
      `%${input.phone}%`
    );

    index += 1;
  }

  const whereClause =
    where.join(
      '\n      AND '
    );

  const countSql = `
    SELECT
      COUNT(*)::int AS total
    FROM hms.blood_donors bd
    WHERE ${whereClause};
  `;

  const countResult =
    await query<{ total: number }>(
      countSql,
      params
    );

  const total =
    countResult.rows[0]?.total ?? 0;

  const dataSql = `
    SELECT
      bd.*
    FROM hms.blood_donors bd
    WHERE ${whereClause}
    ORDER BY
      bd.full_name ASC,
      bd.donor_number ASC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<BloodDonorRow>(
      dataSql,
      [
        ...params,
        input.limit,
        input.offset,
      ]
    );

  return {
    items: result.rows,
    total,
    limit: input.limit,
    offset: input.offset,
  };
}