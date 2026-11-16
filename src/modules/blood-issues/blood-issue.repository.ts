import { query } from '@/lib/database';

import type {
  BloodIssueRow,
} from './blood-issue.types';

import type {
  CreateBloodIssueInput,
  SearchBloodIssuesInput,
  UpdateBloodIssueInput,
} from './blood-issue.validation';

/**
 * ============================================================
 * ORGANIZATION / RELATIONSHIP CHECKS
 * ============================================================
 */

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.patients p
    WHERE p.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function encounterBelongsToOrganization(
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.encounters e
    JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE e.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        encounterId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function encounterBelongsToPatient(
  encounterId: string,
  patientId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.encounters
    WHERE id = $1
      AND patient_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        encounterId,
        patientId,
      ]
    );

  return result.rows.length > 0;
}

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

export async function bloodRequestBelongsToOrganization(
  bloodRequestId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.blood_requests br
    JOIN hms.patients p
      ON p.id = br.patient_id
    WHERE br.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        bloodRequestId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function bloodRequestMatchesPatient(
  bloodRequestId: string,
  patientId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.blood_requests
    WHERE id = $1
      AND patient_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        bloodRequestId,
        patientId,
      ]
    );

  return result.rows.length > 0;
}

export async function bloodUnitBelongsToOrganization(
  bloodUnitId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.blood_units bu
    JOIN hms.facilities f
      ON f.id = bu.facility_id
    WHERE bu.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        bloodUnitId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function bloodUnitIsAvailable(
  bloodUnitId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.blood_units bu
    JOIN hms.facilities f
      ON f.id = bu.facility_id
    WHERE bu.id = $1
      AND f.organization_id = $2
      AND bu.status = 'available'
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        bloodUnitId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function bloodUnitMatchesRequest(
  bloodRequestId: string,
  bloodUnitId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.blood_requests br
    JOIN hms.blood_units bu
      ON bu.id = $2
    WHERE br.id = $1
      AND (
        br.blood_group IS NULL
        OR bu.blood_group IS NULL
        OR br.blood_group = bu.blood_group
      )
      AND (
        br.rhesus_factor IS NULL
        OR bu.rhesus_factor IS NULL
        OR br.rhesus_factor = bu.rhesus_factor
      )
      AND (
        br.component_type = bu.component_type
      )
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        bloodRequestId,
        bloodUnitId,
      ]
    );

  return result.rows.length > 0;
}

export async function compatibleCrossmatchExists(
  bloodRequestId: string,
  bloodUnitId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.blood_crossmatches
    WHERE blood_request_id = $1
      AND blood_unit_id = $2
      AND compatible = true
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        bloodRequestId,
        bloodUnitId,
      ]
    );

  return result.rows.length > 0;
}

/**
 * ============================================================
 * FIND
 * ============================================================
 */

export async function findBloodIssueById(
  organizationId: string,
  bloodIssueId: string
): Promise<BloodIssueRow | null> {
  const sql = `
    SELECT
      bi.*
    FROM hms.blood_issues bi
    JOIN hms.patients p
      ON p.id = bi.patient_id
    WHERE bi.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<BloodIssueRow>(
      sql,
      [
        bloodIssueId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createBloodIssue(
  organizationId: string,
  data: CreateBloodIssueInput
): Promise<BloodIssueRow> {
  const sql = `
    INSERT INTO hms.blood_issues (
      blood_request_id,
      blood_unit_id,
      patient_id,
      encounter_id,
      issued_by_staff_id,
      received_by_staff_id,
      issued_at,
      status,
      returned_at,
      return_reason,
      transfused_at,
      reaction_note
    )
    SELECT
      br.id,
      bu.id,
      p.id,
      $4,
      $5,
      $6,
      COALESCE(
        $7::timestamptz,
        now()
      ),
      COALESCE(
        $8,
        'issued'
      ),
      $9,
      $10,
      $11,
      $12
    FROM hms.blood_requests br
    JOIN hms.patients p
      ON p.id = br.patient_id
    JOIN hms.blood_units bu
      ON bu.id = $2
    JOIN hms.facilities f
      ON f.id = bu.facility_id
    WHERE br.id = $1
      AND p.id = $3
      AND p.organization_id = $13
      AND f.organization_id = $13
    RETURNING *;
  `;

  const result =
    await query<BloodIssueRow>(
      sql,
      [
        data.bloodRequestId,
        data.bloodUnitId,
        data.patientId,
        data.encounterId ?? null,
        data.issuedByStaffId ??
          null,
        data.receivedByStaffId ??
          null,
        data.issuedAt ?? null,
        data.status ?? null,
        data.returnedAt ?? null,
        data.returnReason ?? null,
        data.transfusedAt ?? null,
        data.reactionNote ?? null,
        organizationId,
      ]
    );

  if (
    result.rows.length === 0
  ) {
    throw new Error(
      'BLOOD_REQUEST_OR_UNIT_NOT_FOUND'
    );
  }

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateBloodIssue(
  organizationId: string,
  bloodIssueId: string,
  data: UpdateBloodIssueInput
): Promise<BloodIssueRow | null> {
  const sql = `
    UPDATE hms.blood_issues bi
    SET
      blood_request_id =
        COALESCE(
          $3,
          bi.blood_request_id
        ),

      blood_unit_id =
        COALESCE(
          $4,
          bi.blood_unit_id
        ),

      patient_id =
        COALESCE(
          $5,
          bi.patient_id
        ),

      encounter_id =
        CASE
          WHEN $6::boolean
            THEN $7::uuid
          ELSE bi.encounter_id
        END,

      issued_by_staff_id =
        CASE
          WHEN $8::boolean
            THEN $9::uuid
          ELSE bi.issued_by_staff_id
        END,

      received_by_staff_id =
        CASE
          WHEN $10::boolean
            THEN $11::uuid
          ELSE bi.received_by_staff_id
        END,

      issued_at =
        COALESCE(
          $12::timestamptz,
          bi.issued_at
        ),

      status =
        COALESCE(
          $13,
          bi.status
        ),

      returned_at =
        CASE
          WHEN $14::boolean
            THEN $15::timestamptz
          ELSE bi.returned_at
        END,

      return_reason =
        CASE
          WHEN $16::boolean
            THEN $17::text
          ELSE bi.return_reason
        END,

      transfused_at =
        CASE
          WHEN $18::boolean
            THEN $19::timestamptz
          ELSE bi.transfused_at
        END,

      reaction_note =
        CASE
          WHEN $20::boolean
            THEN $21::text
          ELSE bi.reaction_note
        END

    FROM hms.patients p

    WHERE bi.id = $1
      AND bi.patient_id = p.id
      AND p.organization_id = $2

    RETURNING bi.*;
  `;

  const result =
    await query<BloodIssueRow>(
      sql,
      [
        bloodIssueId,
        organizationId,

        data.bloodRequestId ??
          null,

        data.bloodUnitId ??
          null,

        data.patientId ??
          null,

        data.encounterId !==
          undefined,
        data.encounterId ?? null,

        data.issuedByStaffId !==
          undefined,
        data.issuedByStaffId ??
          null,

        data.receivedByStaffId !==
          undefined,
        data.receivedByStaffId ??
          null,

        data.issuedAt ?? null,

        data.status ?? null,

        data.returnedAt !==
          undefined,
        data.returnedAt ?? null,

        data.returnReason !==
          undefined,
        data.returnReason ??
          null,

        data.transfusedAt !==
          undefined,
        data.transfusedAt ??
          null,

        data.reactionNote !==
          undefined,
        data.reactionNote ??
          null,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchBloodIssues(
  organizationId: string,
  input: SearchBloodIssuesInput
): Promise<{
  items: BloodIssueRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'p.organization_id = $1',
  ];

  const params: Array<
    string
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.bloodRequestId) {
    where.push(
      `bi.blood_request_id = $${index}`
    );

    params.push(
      input.bloodRequestId
    );

    index += 1;
  }

  if (input.bloodUnitId) {
    where.push(
      `bi.blood_unit_id = $${index}`
    );

    params.push(
      input.bloodUnitId
    );

    index += 1;
  }

  if (input.patientId) {
    where.push(
      `bi.patient_id = $${index}`
    );

    params.push(
      input.patientId
    );

    index += 1;
  }

  if (input.encounterId) {
    where.push(
      `bi.encounter_id = $${index}`
    );

    params.push(
      input.encounterId
    );

    index += 1;
  }

  if (
    input.issuedByStaffId
  ) {
    where.push(
      `bi.issued_by_staff_id = $${index}`
    );

    params.push(
      input.issuedByStaffId
    );

    index += 1;
  }

  if (
    input.receivedByStaffId
  ) {
    where.push(
      `bi.received_by_staff_id = $${index}`
    );

    params.push(
      input.receivedByStaffId
    );

    index += 1;
  }

  if (input.status) {
    where.push(
      `bi.status = $${index}`
    );

    params.push(
      input.status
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
    FROM hms.blood_issues bi
    JOIN hms.patients p
      ON p.id = bi.patient_id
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
      bi.*
    FROM hms.blood_issues bi
    JOIN hms.patients p
      ON p.id = bi.patient_id
    WHERE ${whereClause}
    ORDER BY
      bi.issued_at DESC,
      bi.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<BloodIssueRow>(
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