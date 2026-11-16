import { query } from '@/lib/database';

import type {
  BloodDonationRow,
} from './blood-donation.types';

import type {
  CreateBloodDonationInput,
  SearchBloodDonationsInput,
  UpdateBloodDonationInput,
} from './blood-donation.validation';

/**
 * ============================================================
 * ORGANIZATION / RELATIONSHIP CHECKS
 * ============================================================
 */

/**
 * Donor belongs to the organization.
 */
export async function donorBelongsToOrganization(
  donorId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.blood_donors bd
    WHERE bd.id = $1
      AND bd.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        donorId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

/**
 * Facility belongs to the organization.
 */
export async function facilityBelongsToOrganization(
  facilityId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.facilities f
    WHERE f.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        facilityId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

/**
 * Staff belongs to the organization.
 */
export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.staff s
    WHERE s.id = $1
      AND s.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        staffId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

/**
 * ============================================================
 * FIND
 * ============================================================
 */

export async function findBloodDonationById(
  organizationId: string,
  bloodDonationId: string
): Promise<BloodDonationRow | null> {
  const sql = `
    SELECT
      bd.*
    FROM hms.blood_donations bd
    JOIN hms.blood_donors donor
      ON donor.id = bd.donor_id
    JOIN hms.facilities f
      ON f.id = bd.facility_id
    WHERE bd.id = $1
      AND donor.organization_id = $2
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<BloodDonationRow>(
      sql,
      [
        bloodDonationId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findBloodDonationByDonationNumber(
  organizationId: string,
  facilityId: string,
  donationNumber: string
): Promise<BloodDonationRow | null> {
  const sql = `
    SELECT
      bd.*
    FROM hms.blood_donations bd
    JOIN hms.blood_donors donor
      ON donor.id = bd.donor_id
    JOIN hms.facilities f
      ON f.id = bd.facility_id
    WHERE f.organization_id = $1
      AND bd.facility_id = $2
      AND bd.donation_number = $3
    LIMIT 1;
  `;

  const result =
    await query<BloodDonationRow>(
      sql,
      [
        organizationId,
        facilityId,
        donationNumber,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createBloodDonation(
  organizationId: string,
  data: CreateBloodDonationInput
): Promise<BloodDonationRow> {
  const sql = `
    INSERT INTO hms.blood_donations (
      donor_id,
      facility_id,
      donation_number,
      donation_type,
      collected_at,
      collected_by_staff_id,
      volume_ml,
      screening_status,
      notes
    )
    SELECT
      $1,
      $2,
      $3,
      $4,
      COALESCE(
        $5::timestamptz,
        now()
      ),
      $6,
      $7,
      $8,
      $9
    FROM hms.blood_donors donor
    JOIN hms.facilities f
      ON f.id = $2
    WHERE donor.id = $1
      AND donor.organization_id = $10
      AND f.organization_id = $10
    RETURNING *;
  `;

  const result =
    await query<BloodDonationRow>(
      sql,
      [
        data.donorId,
        data.facilityId,
        data.donationNumber,
        data.donationType ?? null,
        data.collectedAt ?? null,
        data.collectedByStaffId ??
          null,
        data.volumeMl ?? null,
        data.screeningStatus ??
          null,
        data.notes ?? null,
        organizationId,
      ]
    );

  if (
    result.rows.length === 0
  ) {
    throw new Error(
      'DONOR_OR_FACILITY_NOT_FOUND'
    );
  }

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateBloodDonation(
  organizationId: string,
  bloodDonationId: string,
  data: UpdateBloodDonationInput
): Promise<BloodDonationRow | null> {
  const sql = `
    UPDATE hms.blood_donations bd
    SET
      donor_id =
        COALESCE(
          $3,
          bd.donor_id
        ),

      facility_id =
        COALESCE(
          $4,
          bd.facility_id
        ),

      donation_number =
        COALESCE(
          $5,
          bd.donation_number
        ),

      donation_type =
        CASE
          WHEN $6::boolean
            THEN $7::text
          ELSE bd.donation_type
        END,

      collected_at =
        COALESCE(
          $8::timestamptz,
          bd.collected_at
        ),

      collected_by_staff_id =
        CASE
          WHEN $9::boolean
            THEN $10::uuid
          ELSE bd.collected_by_staff_id
        END,

      volume_ml =
        CASE
          WHEN $11::boolean
            THEN $12::numeric
          ELSE bd.volume_ml
        END,

      screening_status =
        CASE
          WHEN $13::boolean
            THEN $14::text
          ELSE bd.screening_status
        END,

      notes =
        CASE
          WHEN $15::boolean
            THEN $16::text
          ELSE bd.notes
        END

    FROM hms.blood_donors donor
    JOIN hms.facilities f
      ON f.id = bd.facility_id

    WHERE bd.id = $1
      AND donor.id = bd.donor_id
      AND donor.organization_id = $2
      AND f.organization_id = $2

    RETURNING bd.*;
  `;

  const result =
    await query<BloodDonationRow>(
      sql,
      [
        bloodDonationId,
        organizationId,

        data.donorId ?? null,

        data.facilityId ?? null,

        data.donationNumber ?? null,

        data.donationType !==
          undefined,
        data.donationType ?? null,

        data.collectedAt ?? null,

        data.collectedByStaffId !==
          undefined,
        data.collectedByStaffId ??
          null,

        data.volumeMl !==
          undefined,
        data.volumeMl ?? null,

        data.screeningStatus !==
          undefined,
        data.screeningStatus ??
          null,

        data.notes !==
          undefined,
        data.notes ?? null,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * DELETE
 * ============================================================
 */

export async function deleteBloodDonation(
  organizationId: string,
  bloodDonationId: string
): Promise<boolean> {
  const sql = `
    DELETE FROM hms.blood_donations bd
    USING
      hms.blood_donors donor,
      hms.facilities f
    WHERE bd.id = $1
      AND donor.id = bd.donor_id
      AND f.id = bd.facility_id
      AND donor.organization_id = $2
      AND f.organization_id = $2;
  `;

  const result =
    await query(
      sql,
      [
        bloodDonationId,
        organizationId,
      ]
    );

  return result.rowCount === 1;
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchBloodDonations(
  organizationId: string,
  input: SearchBloodDonationsInput
): Promise<{
  items: BloodDonationRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'donor.organization_id = $1',
    'f.organization_id = $1',
  ];

  const params: Array<
    string | number
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.donorId) {
    where.push(
      `bd.donor_id = $${index}`
    );

    params.push(
      input.donorId
    );

    index += 1;
  }

  if (input.facilityId) {
    where.push(
      `bd.facility_id = $${index}`
    );

    params.push(
      input.facilityId
    );

    index += 1;
  }

  if (input.donationNumber) {
    where.push(
      `bd.donation_number ILIKE $${index}`
    );

    params.push(
      `%${input.donationNumber}%`
    );

    index += 1;
  }

  if (input.donationType) {
    where.push(
      `bd.donation_type ILIKE $${index}`
    );

    params.push(
      `%${input.donationType}%`
    );

    index += 1;
  }

  if (input.collectedByStaffId) {
    where.push(
      `bd.collected_by_staff_id = $${index}`
    );

    params.push(
      input.collectedByStaffId
    );

    index += 1;
  }

  if (input.screeningStatus) {
    where.push(
      `bd.screening_status ILIKE $${index}`
    );

    params.push(
      `%${input.screeningStatus}%`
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
    FROM hms.blood_donations bd
    JOIN hms.blood_donors donor
      ON donor.id = bd.donor_id
    JOIN hms.facilities f
      ON f.id = bd.facility_id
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
    FROM hms.blood_donations bd
    JOIN hms.blood_donors donor
      ON donor.id = bd.donor_id
    JOIN hms.facilities f
      ON f.id = bd.facility_id
    WHERE ${whereClause}
    ORDER BY
      bd.collected_at DESC,
      bd.donation_number DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<BloodDonationRow>(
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