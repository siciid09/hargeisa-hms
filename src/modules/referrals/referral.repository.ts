import type { PoolClient } from 'pg';

import {
  query,
} from '@/lib/database';

import { OPEN_REFERRAL_STATUSES } from './referral.workflow';

import type {
  CreateReferralDTO,
  UpdateReferralDTO,
} from './referral.types';

import type {
  ReferralRow,
} from './referral.mapper';

export interface ReferralSearchResult {
  rows: ReferralRow[];
  total: number;
}

export interface ReferralScopeRow {
  patient_id: string;
  encounter_id: string | null;
  service_request_id: string | null;
  from_department_id: string | null;
  to_department_id: string | null;
}

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.patients
        WHERE id = $1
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

export async function encounterBelongsToOrganization(
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT e.id
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE e.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        encounterId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function encounterMatchesPatient(
  encounterId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT e.id
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE e.id = $1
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

export async function serviceRequestBelongsToOrganization(
  serviceRequestId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT sr.id
        FROM hms.service_requests sr
        INNER JOIN hms.facilities f
          ON f.id = sr.facility_id
        WHERE sr.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        serviceRequestId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function serviceRequestMatchesPatient(
  serviceRequestId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT sr.id
        FROM hms.service_requests sr
        INNER JOIN hms.facilities f
          ON f.id = sr.facility_id
        WHERE sr.id = $1
          AND sr.patient_id = $2
          AND f.organization_id = $3
        LIMIT 1;
      `,
      [
        serviceRequestId,
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function departmentBelongsToOrganization(
  departmentId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT d.id
        FROM hms.departments d
        INNER JOIN hms.facilities f
          ON f.id = d.facility_id
        WHERE d.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        departmentId,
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
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.staff
        WHERE id = $1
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

export async function createReferral(
  data: CreateReferralDTO
): Promise<ReferralRow> {
  const result =
    await query<ReferralRow>(
      `
        INSERT INTO hms.referrals (
          patient_id,
          encounter_id,
          service_request_id,
          referral_type,
          from_department_id,
          to_department_id,
          to_organization_name,
          referred_by_staff_id,
          reason,
          priority,
          status,
          referred_at,
          accepted_at,
          completed_at,
          notes
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8,
          $9, $10, $11, $12, $13, $14, $15
        )
        RETURNING
          id,
          patient_id,
          encounter_id,
          service_request_id,
          referral_type,
          from_department_id,
          to_department_id,
          to_organization_name,
          referred_by_staff_id,
          reason,
          priority,
          status,
          referred_at,
          accepted_at,
          completed_at,
          notes;
      `,
      [
        data.patientId,
        data.encounterId ?? null,
        data.serviceRequestId ?? null,
        data.referralType ?? null,
        data.fromDepartmentId ?? null,
        data.toDepartmentId ?? null,
        data.toOrganizationName ?? null,
        data.referredByStaffId ?? null,
        data.reason,
        data.priority ?? null,
        data.status ?? 'requested',
        data.referredAt ?? new Date().toISOString(),
        data.acceptedAt ?? null,
        data.completedAt ?? null,
        data.notes ?? null,
      ]
    );

  return result.rows[0];
}

export async function findReferralById(
  referralId: string,
  organizationId: string
): Promise<ReferralRow | null> {
  const result =
    await query<ReferralRow>(
      `
        SELECT
          r.id,
          r.patient_id,
          r.encounter_id,
          r.service_request_id,
          r.referral_type,
          r.from_department_id,
          r.to_department_id,
          r.to_organization_name,
          r.referred_by_staff_id,
          r.reason,
          r.priority,
          r.status,
          r.referred_at,
          r.accepted_at,
          r.completed_at,
          r.notes
        FROM hms.referrals r
        INNER JOIN hms.patients p
          ON p.id = r.patient_id
        WHERE r.id = $1
          AND p.organization_id = $2
        LIMIT 1;
      `,
      [
        referralId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findReferralScope(
  referralId: string,
  organizationId: string
): Promise<ReferralScopeRow | null> {
  const result =
    await query<ReferralScopeRow>(
      `
        SELECT
          r.patient_id,
          r.encounter_id,
          r.service_request_id,
          r.from_department_id,
          r.to_department_id
        FROM hms.referrals r
        INNER JOIN hms.patients p
          ON p.id = r.patient_id
        WHERE r.id = $1
          AND p.organization_id = $2
        LIMIT 1;
      `,
      [
        referralId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function searchReferrals(
  organizationId: string,
  options: {
    patientId?: string;
    encounterId?: string;
    serviceRequestId?: string;
    referralType?: string;
    fromDepartmentId?: string;
    toDepartmentId?: string;
    toOrganizationName?: string;
    referredByStaffId?: string;
    priority?: string;
    status?: string;
    referredFrom?: string;
    referredTo?: string;
    q?: string;
    id?: string;
    limit: number;
    offset: number;
  }
): Promise<ReferralSearchResult> {
  const values: unknown[] = [
    organizationId,
  ];

  let index = 2;

  let where = `
    WHERE p.organization_id = $1
  `;

  const addCondition = (
    clause: string,
    value: unknown
  ) => {
    where += `
      AND ${clause.replace(
        '$INDEX',
        `$${index}`
      )}
    `;

    values.push(value);
    index++;
  };

  if (options.id) {
    addCondition(
      `r.id = $INDEX`,
      options.id
    );
  }

  if (options.patientId) {
    addCondition(
      `r.patient_id = $INDEX`,
      options.patientId
    );
  }

  if (options.encounterId) {
    addCondition(
      `r.encounter_id = $INDEX`,
      options.encounterId
    );
  }

  if (options.serviceRequestId) {
    addCondition(
      `r.service_request_id = $INDEX`,
      options.serviceRequestId
    );
  }

  if (options.referralType) {
    addCondition(
      `r.referral_type = $INDEX`,
      options.referralType
    );
  }

  if (options.fromDepartmentId) {
    addCondition(
      `r.from_department_id = $INDEX`,
      options.fromDepartmentId
    );
  }

  if (options.toDepartmentId) {
    addCondition(
      `r.to_department_id = $INDEX`,
      options.toDepartmentId
    );
  }

  if (options.toOrganizationName) {
    addCondition(
      `r.to_organization_name ILIKE $INDEX`,
      `%${options.toOrganizationName}%`
    );
  }

  if (options.referredByStaffId) {
    addCondition(
      `r.referred_by_staff_id = $INDEX`,
      options.referredByStaffId
    );
  }

  if (options.priority) {
    addCondition(
      `r.priority = $INDEX`,
      options.priority
    );
  }

  if (options.status === 'open') {
    // Work-queue view: everything still awaiting a decision or completion.
    addCondition(
      `r.status = ANY($INDEX::text[])`,
      [...OPEN_REFERRAL_STATUSES]
    );
  } else if (options.status) {
    addCondition(
      `r.status = $INDEX`,
      options.status
    );
  }

  if (options.referredFrom) {
    addCondition(
      `r.referred_at >= $INDEX`,
      options.referredFrom
    );
  }

  if (options.referredTo) {
    addCondition(
      `r.referred_at <= $INDEX`,
      options.referredTo
    );
  }

  if (options.q) {
    where += `
      AND (
        r.reason ILIKE $${index}
        OR r.notes ILIKE $${index}
        OR r.referral_type ILIKE $${index}
        OR r.to_organization_name ILIKE $${index}
        OR p.medical_record_number ILIKE $${index}
        OR concat_ws(' ', p.first_name, p.middle_name, p.last_name) ILIKE $${index}
      )
    `;

    values.push(
      `%${options.q}%`
    );

    index++;
  }

  const limitIndex =
    index;

  const offsetIndex =
    index + 1;

  values.push(
    options.limit,
    options.offset
  );

  const result =
    await query<
      ReferralRow & {
        total_count: string | number;
      }
    >(
      `
        SELECT
          r.id,
          r.patient_id,
          r.encounter_id,
          r.service_request_id,
          r.referral_type,
          r.from_department_id,
          r.to_department_id,
          r.to_organization_name,
          r.referred_by_staff_id,
          r.reason,
          r.priority,
          r.status,
          r.referred_at,
          r.accepted_at,
          r.completed_at,
          r.notes,
          p.medical_record_number AS patient_mrn,
          NULLIF(concat_ws(' ', p.first_name, p.last_name), '') AS patient_name,
          fd.name AS from_department_name,
          td.name AS to_department_name,
          COUNT(*) OVER() AS total_count
        FROM hms.referrals r
        INNER JOIN hms.patients p
          ON p.id = r.patient_id
        LEFT JOIN hms.departments fd
          ON fd.id = r.from_department_id
        LEFT JOIN hms.departments td
          ON td.id = r.to_department_id

        ${where}

        ORDER BY
          r.referred_at DESC,
          r.id DESC

        LIMIT $${limitIndex}
        OFFSET $${offsetIndex};
      `,
      values
    );

  const total =
    result.rows.length > 0
      ? Number(
          result.rows[0].total_count
        )
      : 0;

  return {
    rows:
      result.rows.map(
        ({
          total_count: _total,
          ...row
        }) => row
      ),
    total,
  };
}

export async function updateReferral(
  referralId: string,
  organizationId: string,
  data: UpdateReferralDTO
): Promise<ReferralRow | null> {
  const setClauses: string[] = [];
  const values: unknown[] = [];

  let index = 1;

  const fieldMap: Record<
    string,
    string
  > = {
    patientId:
      'patient_id',
    encounterId:
      'encounter_id',
    serviceRequestId:
      'service_request_id',
    referralType:
      'referral_type',
    fromDepartmentId:
      'from_department_id',
    toDepartmentId:
      'to_department_id',
    toOrganizationName:
      'to_organization_name',
    referredByStaffId:
      'referred_by_staff_id',
    reason:
      'reason',
    priority:
      'priority',
    status:
      'status',
    acceptedAt:
      'accepted_at',
    completedAt:
      'completed_at',
    notes:
      'notes',
  };

  for (const [
    key,
    value,
  ] of Object.entries(data)) {
    if (
      value === undefined
    ) {
      continue;
    }

    const column =
      fieldMap[key];

    if (!column) {
      continue;
    }

    setClauses.push(
      `${column} = $${index}`
    );

    values.push(value);
    index++;
  }

  if (
    setClauses.length === 0
  ) {
    return findReferralById(
      referralId,
      organizationId
    );
  }

  const idIndex =
    index;

  const organizationIndex =
    index + 1;

  values.push(
    referralId,
    organizationId
  );

  const result =
    await query<ReferralRow>(
      `
        UPDATE hms.referrals r
        SET
          ${setClauses.join(', ')}

        FROM hms.patients p

        WHERE
          r.id = $${idIndex}
          AND r.patient_id = p.id
          AND p.organization_id = $${organizationIndex}

        RETURNING
          r.id,
          r.patient_id,
          r.encounter_id,
          r.service_request_id,
          r.referral_type,
          r.from_department_id,
          r.to_department_id,
          r.to_organization_name,
          r.referred_by_staff_id,
          r.reason,
          r.priority,
          r.status,
          r.referred_at,
          r.accepted_at,
          r.completed_at,
          r.notes;
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteReferral(
  referralId: string,
  organizationId: string
): Promise<ReferralRow | null> {
  const result =
    await query<ReferralRow>(
      `
        DELETE FROM hms.referrals r
        USING hms.patients p
        WHERE
          r.id = $1
          AND r.patient_id = p.id
          AND p.organization_id = $2

        RETURNING
          r.id,
          r.patient_id,
          r.encounter_id,
          r.service_request_id,
          r.referral_type,
          r.from_department_id,
          r.to_department_id,
          r.to_organization_name,
          r.referred_by_staff_id,
          r.reason,
          r.priority,
          r.status,
          r.referred_at,
          r.accepted_at,
          r.completed_at,
          r.notes;
      `,
      [
        referralId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}
/**
 * Lock one referral (scoped to the organization through its patient) for a status
 * transition. Must run inside a transaction.
 */
export async function lockReferralForTransition(
  client: PoolClient,
  referralId: string,
  organizationId: string
): Promise<ReferralRow | null> {
  const result = await client.query<ReferralRow>(
    `
      SELECT r.id, r.patient_id, r.encounter_id, r.service_request_id, r.referral_type,
        r.from_department_id, r.to_department_id, r.to_organization_name,
        r.referred_by_staff_id, r.reason, r.priority, r.status, r.referred_at,
        r.accepted_at, r.completed_at, r.notes
      FROM hms.referrals r
      INNER JOIN hms.patients p ON p.id = r.patient_id
      WHERE r.id = $1
        AND p.organization_id = $2
      FOR UPDATE OF r
    `,
    [referralId, organizationId]
  );
  return result.rows[0] ?? null;
}

/**
 * Apply a planned status change. The `status = expected` guard makes a concurrent
 * transition fail closed (0 rows) instead of overwriting another user's decision.
 */
export async function applyReferralTransition(
  client: PoolClient,
  referralId: string,
  expectedStatus: string,
  change: {
    status: string;
    acceptedAt?: string;
    completedAt?: string;
    notes: string | null;
  }
): Promise<ReferralRow | null> {
  const result = await client.query<ReferralRow>(
    `
      UPDATE hms.referrals
      SET status = $3,
          accepted_at = COALESCE($4::timestamptz, accepted_at),
          completed_at = COALESCE($5::timestamptz, completed_at),
          notes = $6
      WHERE id = $1
        AND status = $2
      RETURNING id, patient_id, encounter_id, service_request_id, referral_type,
        from_department_id, to_department_id, to_organization_name,
        referred_by_staff_id, reason, priority, status, referred_at,
        accepted_at, completed_at, notes
    `,
    [
      referralId,
      expectedStatus,
      change.status,
      change.acceptedAt ?? null,
      change.completedAt ?? null,
      change.notes,
    ]
  );
  return result.rows[0] ?? null;
}
