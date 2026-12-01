import { query, transaction } from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { ConflictError } from '@/lib/errors';
import { mapAdmissionRowToAdmission } from './admission.mapper';
import type { Admission } from './admission.types';

import type {
  CreateAdmissionDTO,
  UpdateAdmissionDTO,
} from './admission.types';

import type {
  AdmissionRow,
} from './admission.mapper';
import { patientSearchSql } from '@/lib/search-sql';

export interface AdmissionSearchResult {
  rows: Array<
    AdmissionRow & {
      total_count:
        | string
        | number;
    }
  >;
  total: number;
}

export async function findEncounterScope(
  encounterId: string,
  organizationId: string
): Promise<{
  id: string;
  patient_id: string;
  facility_id: string;
  organization_id: string;
} | null> {
  const result =
    await query<{
      id: string;
      patient_id: string;
      facility_id: string;
      organization_id: string;
    }>(
      `
        SELECT
          e.id,
          e.patient_id,
          e.facility_id,
          f.organization_id
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE
          e.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        encounterId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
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

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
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

export async function createAdmission(
  organizationId: string,
  authUserId: string,
  data: CreateAdmissionDTO,
  idempotencyKey?: string,
  requestHash?: string
): Promise<{ row: AdmissionRow | null; replayed: Admission | null }> {
  if (Boolean(idempotencyKey) !== Boolean(requestHash)) {
    throw new Error('Admission idempotency key and request hash must be provided together.');
  }
  return transaction(async (client) => {
    const encounter = await client.query<{
      id: string;
      patient_id: string;
      facility_id: string;
    }>(`
      SELECT e.id, e.patient_id, e.facility_id
      FROM hms.encounters e
      INNER JOIN hms.facilities f ON f.id = e.facility_id
      WHERE e.id = $1 AND f.organization_id = $2
      FOR UPDATE OF e;
    `, [data.encounterId, organizationId]);
    const scope = encounter.rows[0];
    if (!scope) throw new Error('The selected encounter was not found in this organization.');
    if (scope.patient_id !== data.patientId) throw new Error('The admission patient does not match the encounter patient.');

    const actor = await client.query<{ id: string; app_user_id: string }>(`
      SELECT s.id
        , u.id AS app_user_id
      FROM hms.app_users u
      INNER JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2
      WHERE u.auth_user_id = $1
      ORDER BY s.updated_at DESC, s.id
      LIMIT 1;
    `, [authUserId, organizationId]);
    const admittedByStaffId = actor.rows[0]?.id;
    if (!admittedByStaffId) throw new Error('The signed-in staff account could not be resolved in this organization.');

    let requestId: string | null = null;
    if (idempotencyKey && requestHash) {
      const insertedRequest = await client.query<{ id: string }>(`
        INSERT INTO hms.admission_creation_requests
          (organization_id, actor_user_id, encounter_id, patient_id, idempotency_key, request_hash)
        VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (organization_id, actor_user_id, idempotency_key) DO NOTHING
        RETURNING id;
      `, [organizationId, actor.rows[0].app_user_id, data.encounterId, data.patientId, idempotencyKey, requestHash]);
      if (insertedRequest.rows[0]) {
        requestId = insertedRequest.rows[0].id;
      } else {
        const existingRequest = await client.query<{ request_hash: string; request_status: string; response_json: Admission | null }>(`
          SELECT request_hash, request_status, response_json
          FROM hms.admission_creation_requests
          WHERE organization_id=$1 AND actor_user_id=$2 AND idempotency_key=$3
          FOR UPDATE;
        `, [organizationId, actor.rows[0].app_user_id, idempotencyKey]);
        const existing = existingRequest.rows[0];
        if (!existing) throw new ConflictError('The idempotent admission request could not be resolved. Retry with a new key.');
        if (existing.request_hash !== requestHash) throw new ConflictError('Idempotency-Key was already used with a different admission request.');
        if (existing.request_status !== 'completed' || !existing.response_json) throw new ConflictError('The original admission request has not completed.');
        return { row: null, replayed: existing.response_json };
      }
    }

    // Note 47: the department is the chosen one, else the visit's, else the admitting person's own.
    if (data.departmentId) {
      const department = await client.query('SELECT 1 FROM hms.departments WHERE id = $1 AND facility_id = $2 AND active', [data.departmentId, scope.facility_id]);
      if (!department.rows[0]) throw new ConflictError('Choose an active department of the facility where the patient is admitted.');
      await client.query('UPDATE hms.encounters SET department_id = $2, updated_at = now() WHERE id = $1 AND department_id IS DISTINCT FROM $2::uuid', [data.encounterId, data.departmentId]);
    } else {
      await client.query(`UPDATE hms.encounters e SET department_id = (SELECT sa.department_id FROM hms.staff_department_assignments sa
          JOIN hms.departments d ON d.id = sa.department_id AND d.facility_id = e.facility_id AND d.active
          WHERE sa.staff_id = $2 AND sa.active AND (sa.ends_at IS NULL OR sa.ends_at > now()) ORDER BY sa.is_primary DESC NULLS LAST LIMIT 1)
        WHERE e.id = $1 AND e.department_id IS NULL`, [data.encounterId, admittedByStaffId]);
    }

    const sequence = await client.query<{ prefix: string | null; next_value: number | string; padding: number }>(`
      INSERT INTO hms.number_sequences (
        organization_id, facility_id, sequence_key, prefix, next_value, padding, reset_period
      ) VALUES ($1, $2, 'ADM', 'ADM-', 2, 6, 'never')
      ON CONFLICT (organization_id, facility_id, sequence_key)
      DO UPDATE SET next_value = hms.number_sequences.next_value + 1
      RETURNING prefix, next_value, padding;
    `, [organizationId, scope.facility_id]);
    const sequenceRow = sequence.rows[0];
    if (!sequenceRow) throw new Error('Failed to generate the admission number.');
    const admissionNumber = `${sequenceRow.prefix ?? 'ADM-'}${String(Number(sequenceRow.next_value) - 1).padStart(sequenceRow.padding, '0')}`;

    const result = await client.query<AdmissionRow>(`
      INSERT INTO hms.admissions (
        encounter_id, patient_id, admission_number, admitted_by_staff_id,
        admission_type, admission_source, admission_reason, admitted_at,
        expected_discharge_at, status, metadata
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'admitted', '{}'::jsonb)
      RETURNING id, encounter_id, patient_id, admission_number, admitted_by_staff_id,
        admission_type, admission_source, admission_reason, admitted_at,
        expected_discharge_at, discharged_at, discharge_disposition, status,
        metadata, created_at, updated_at;
    `, [
      data.encounterId,
      data.patientId,
      admissionNumber,
      admittedByStaffId,
      data.admissionType ?? null,
      data.admissionSource ?? null,
      data.admissionReason ?? null,
      data.admittedAt,
      data.expectedDischargeAt ?? null,
    ]);
    const admission = result.rows[0];
    if (!admission) throw new Error('Failed to create the admission.');

    await writeAuditEvent(client, {
      organizationId,
      authUserId,
      action: 'admission.created',
      entityType: 'admission',
      entityId: admission.id,
      patientId: admission.patient_id,
      encounterId: admission.encounter_id,
      newValues: { admissionNumber, status: 'admitted', admissionType: data.admissionType ?? null },
    });
    if (requestId) {
      const response = mapAdmissionRowToAdmission(admission);
      const completedRequest = await client.query(`
        UPDATE hms.admission_creation_requests
        SET request_status='completed', admission_id=$2, response_json=$3::jsonb, completed_at=now()
        WHERE id=$1 AND request_status='processing';
      `, [requestId, admission.id, JSON.stringify(response)]);
      if (completedRequest.rowCount !== 1) throw new Error('The admission idempotency request could not be completed.');
      return { replayed: null, row: admission };
    }
    return { replayed: null, row: admission };
  });
}

export async function findAdmissionById(
  organizationId: string,
  admissionId: string
): Promise<AdmissionRow | null> {
  const result = await query<AdmissionRow>(`
    SELECT ${admissionProjection}
    ${admissionJoins}
    WHERE a.id = $1 AND f.organization_id = $2
    LIMIT 1;
  `, [admissionId, organizationId]);

  return result.rows[0] ?? null;
}

export async function searchAdmissions(
  organizationId: string,
  options: {
    encounterId?: string;
    patientId?: string;
    admissionNumber?: string;
    admissionType?: string;
    admissionSource?: string;
    status?: string;
    admittedFrom?: string;
    admittedTo?: string;
    facilityName?: string;
    departmentName?: string;
    wardName?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<AdmissionSearchResult> {
  const values: unknown[] = [
    organizationId,
  ];

  let index = 2;

  let where = `
    WHERE
      f.organization_id = $1
  `;

  const addCondition = (
    sql: string,
    value: unknown
  ) => {
    where += `
      AND ${sql.replace(
        '$INDEX',
        `$${index}`
      )}
    `;

    values.push(value);
    index++;
  };

  if (
    options.encounterId
  ) {
    addCondition(
      `a.encounter_id = $INDEX`,
      options.encounterId
    );
  }

  if (
    options.patientId
  ) {
    addCondition(
      `a.patient_id = $INDEX`,
      options.patientId
    );
  }

  if (
    options.admissionNumber
  ) {
    addCondition(
      `a.admission_number = $INDEX`,
      options.admissionNumber
    );
  }

  if (
    options.admissionType
  ) {
    addCondition(
      `a.admission_type ILIKE $INDEX`,
      `%${options.admissionType}%`
    );
  }

  if (
    options.admissionSource
  ) {
    addCondition(
      `a.admission_source ILIKE $INDEX`,
      `%${options.admissionSource}%`
    );
  }

  if (
    options.status
  ) {
    addCondition(
      `a.status = $INDEX`,
      options.status
    );
  }

  if (
    options.admittedFrom
  ) {
    addCondition(
      `a.admitted_at >= $INDEX`,
      options.admittedFrom
    );
  }

  if (
    options.admittedTo
  ) {
    addCondition(
      `a.admitted_at <= $INDEX`,
      options.admittedTo
    );
  }

  if (options.facilityName) {
    addCondition(`f.name ILIKE $INDEX`, `%${options.facilityName}%`);
  }

  if (options.departmentName) {
    addCondition(`d.name ILIKE $INDEX`, `%${options.departmentName}%`);
  }

  if (options.wardName) {
    addCondition(`current_bed.ward_name ILIKE $INDEX`, `%${options.wardName}%`);
  }

  if (options.q) {
    where += `
      AND (
        a.admission_number ILIKE $${index}
        OR a.admission_type ILIKE $${index}
        OR a.admission_source ILIKE $${index}
        OR a.admission_reason ILIKE $${index}
        OR a.discharge_disposition ILIKE $${index}
        OR a.status ILIKE $${index}
        OR ${patientSearchSql('p', `$${index}`)}
        OR f.name ILIKE $${index}
        OR d.name ILIKE $${index}
        OR current_bed.ward_name ILIKE $${index}
        OR current_bed.room_number ILIKE $${index}
        OR current_bed.bed_number ILIKE $${index}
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

  const result = await query<AdmissionRow & { total_count: string | number }>(`
    SELECT ${admissionProjection}, COUNT(*) OVER() AS total_count
    ${admissionJoins}
    ${where}
    ORDER BY a.admitted_at DESC, a.id DESC
    LIMIT $${limitIndex} OFFSET $${offsetIndex};
  `, values);

  const total =
    result.rows.length > 0
      ? Number(
          result.rows[0].total_count
        )
      : 0;

  return {
    rows:
      result.rows,
    total,
  };
}

export async function updateAdmission(
  organizationId: string,
  authUserId: string,
  admissionId: string,
  data: UpdateAdmissionDTO
): Promise<AdmissionRow | null> {
  const fieldMap: Record<string, string> = {
    admissionType: 'admission_type',
    admissionSource: 'admission_source',
    admissionReason: 'admission_reason',
    admittedAt: 'admitted_at',
    expectedDischargeAt: 'expected_discharge_at',
  };
  const changes = Object.entries(data).filter(([key, value]) => fieldMap[key] && value !== undefined);
  if (changes.length === 0) return findAdmissionById(organizationId, admissionId);

  return transaction(async (client) => {
    const current = await client.query<{ id: string; patient_id: string; encounter_id: string; status: string }>(`
      SELECT a.id, a.patient_id, a.encounter_id, a.status
      FROM hms.admissions a
      INNER JOIN hms.encounters e ON e.id = a.encounter_id
      INNER JOIN hms.facilities f ON f.id = e.facility_id
      WHERE a.id = $1 AND f.organization_id = $2
      FOR UPDATE OF a;
    `, [admissionId, organizationId]);
    const existing = current.rows[0];
    if (!existing) return null;
    if (existing.status !== 'admitted') throw new ConflictError('Only an admitted record can be edited.');

    const values: unknown[] = [];
    const setClauses = changes.map(([key, value]) => {
      values.push(value);
      return `${fieldMap[key]} = $${values.length}`;
    });
    values.push(admissionId, organizationId);
    const result = await client.query<AdmissionRow>(`
      UPDATE hms.admissions a
      SET ${setClauses.join(', ')}, updated_at = now()
      FROM hms.encounters e
      INNER JOIN hms.facilities f ON f.id = e.facility_id
      WHERE a.id = $${values.length - 1}
        AND a.encounter_id = e.id
        AND f.organization_id = $${values.length}
        AND a.status = 'admitted'
      RETURNING a.id, a.encounter_id, a.patient_id, a.admission_number,
        a.admitted_by_staff_id, a.admission_type, a.admission_source,
        a.admission_reason, a.admitted_at, a.expected_discharge_at,
        a.discharged_at, a.discharge_disposition, a.status, a.metadata,
        a.created_at, a.updated_at;
    `, values);
    const admission = result.rows[0];
    if (!admission) throw new ConflictError('The admission is no longer editable.');

    await writeAuditEvent(client, {
      organizationId,
      authUserId,
      action: 'admission.updated',
      entityType: 'admission',
      entityId: admission.id,
      patientId: admission.patient_id,
      encounterId: admission.encounter_id,
      newValues: { updatedFields: changes.map(([key]) => key) },
    });
    return admission;
  });
}

export async function deleteAdmission(
  organizationId: string,
  admissionId: string
): Promise<AdmissionRow | null> {
  const result =
    await query<AdmissionRow>(
      `
        DELETE FROM hms.admissions a

        USING hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id

        WHERE
          a.id = $1
          AND a.encounter_id = e.id
          AND f.organization_id = $2

        RETURNING
          a.id,
          a.encounter_id,
          a.patient_id,
          a.admission_number,
          a.admitted_by_staff_id,
          a.admission_type,
          a.admission_source,
          a.admission_reason,
          a.admitted_at,
          a.expected_discharge_at,
          a.discharged_at,
          a.discharge_disposition,
          a.status,
          a.metadata,
          a.created_at,
          a.updated_at;
      `,
      [
        admissionId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

const admissionProjection = `
  a.id,
  a.encounter_id,
  a.patient_id,
  a.admission_number,
  a.admitted_by_staff_id,
  a.admission_type,
  a.admission_source,
  a.admission_reason,
  a.admitted_at,
  a.expected_discharge_at,
  a.discharged_at,
  a.discharge_disposition,
  a.status,
  a.metadata,
  a.created_at,
  a.updated_at,
  NULLIF(concat_ws(' ', NULLIF(trim(COALESCE(p.preferred_name, p.first_name)), ''), NULLIF(trim(p.middle_name), ''), NULLIF(trim(p.last_name), '')), '') AS patient_name,
  p.medical_record_number,
  p.date_of_birth AS patient_date_of_birth,
  p.sex_at_birth AS patient_sex_at_birth,
  f.id AS facility_id,
  f.name AS facility_name,
  e.department_id,
  d.name AS department_name,
  e.encounter_number,
  e.encounter_type,
  e.service_type,
  e.status AS encounter_status,
  NULLIF(concat_ws(' ', NULLIF(trim(attending.first_name), ''), NULLIF(trim(attending.last_name), '')), '') AS attending_staff_name,
  NULLIF(concat_ws(' ', NULLIF(trim(admitting.first_name), ''), NULLIF(trim(admitting.last_name), '')), '') AS admitted_by_staff_name,
  current_bed.assignment_id AS current_bed_assignment_id,
  current_bed.bed_id AS current_bed_id,
  current_bed.bed_number AS current_bed_number,
  current_bed.bed_type AS current_bed_type,
  current_bed.ward_id AS current_ward_id,
  current_bed.ward_name AS current_ward_name,
  current_bed.room_id AS current_room_id,
  current_bed.room_number AS current_room_number,
  current_bed.location_id AS current_location_id,
  current_bed.location_name AS current_location_name,
  current_bed.facility_id AS current_facility_id,
  current_bed.facility_name AS current_facility_name,
  current_bed.starts_at AS current_assignment_starts_at
`;

const admissionJoins = `
  FROM hms.admissions a
  INNER JOIN hms.encounters e ON e.id = a.encounter_id
  INNER JOIN hms.facilities f ON f.id = e.facility_id
  LEFT JOIN hms.patients p ON p.id = a.patient_id AND p.organization_id = f.organization_id
  LEFT JOIN hms.departments d ON d.id = e.department_id
  LEFT JOIN hms.staff attending ON attending.id = e.attending_staff_id
  LEFT JOIN hms.staff admitting ON admitting.id = a.admitted_by_staff_id
  LEFT JOIN LATERAL (
    SELECT
      ba.id AS assignment_id,
      b.id AS bed_id,
      b.bed_number,
      b.bed_type,
      w.id AS ward_id,
      w.name AS ward_name,
      r.id AS room_id,
      r.room_number,
      COALESCE(b.location_id, w.location_id) AS location_id,
      l.name AS location_name,
      f2.id AS facility_id,
      f2.name AS facility_name,
      ba.starts_at
    FROM hms.bed_assignments ba
    INNER JOIN hms.beds b ON b.id = ba.bed_id
    INNER JOIN hms.wards w ON w.id = b.ward_id
    INNER JOIN hms.facilities f2 ON f2.id = w.facility_id
    LEFT JOIN hms.rooms r ON r.id = b.room_id
    LEFT JOIN hms.locations l ON l.id = COALESCE(b.location_id, w.location_id)
    WHERE ba.admission_id = a.id
      AND f2.organization_id = f.organization_id
      AND ba.status = 'active'
      AND ba.ends_at IS NULL
    ORDER BY ba.starts_at DESC, ba.id DESC
    LIMIT 1
  ) current_bed ON TRUE
`;
