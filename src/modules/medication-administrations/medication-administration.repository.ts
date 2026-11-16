import { query } from '@/lib/database';

import type {
  MedicationAdministrationRow,
} from './medication-administration.types';

import type {
  CreateMedicationAdministrationInput,
  SearchMedicationAdministrationsInput,
  UpdateMedicationAdministrationInput,
} from './medication-administration.validation';

/**
 * ============================================================
 * ORGANIZATION / RELATIONSHIP VALIDATION
 * ============================================================
 */

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.patients
    WHERE id = $1
      AND organization_id = $2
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

export async function medicationBelongsToOrganization(
  medicationId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.medications
    WHERE id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        medicationId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function medicationIsActive(
  medicationId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.medications
    WHERE id = $1
      AND organization_id = $2
      AND active = true
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        medicationId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function medicationRequestBelongsToOrganization(
  medicationRequestId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.medication_requests mr
    JOIN hms.patients p
      ON p.id = mr.patient_id
    WHERE mr.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        medicationRequestId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function medicationRequestMatchesPatientAndMedication(
  medicationRequestId: string,
  patientId: string,
  medicationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.medication_requests
    WHERE id = $1
      AND patient_id = $2
      AND medication_id = $3
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        medicationRequestId,
        patientId,
        medicationId,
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
    FROM hms.staff
    WHERE id = $1
      AND organization_id = $2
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

export async function findMedicationAdministrationById(
  organizationId: string,
  medicationAdministrationId: string
): Promise<MedicationAdministrationRow | null> {
  const sql = `
    SELECT ma.*,
      COALESCE(NULLIF(BTRIM(p.preferred_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name)), '')) AS patient_name,
      p.medical_record_number,
      m.generic_name AS medication_generic_name,
      m.brand_name AS medication_brand_name,
      m.strength AS medication_strength,
      m.dosage_form AS medication_dosage_form,
      mr.prescription_number,
      e.encounter_number,
      COALESCE(NULLIF(BTRIM(s.display_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', s.first_name, s.middle_name, s.last_name)), '')) AS administered_by_staff_name
    FROM hms.medication_administrations ma
    JOIN hms.patients p
      ON p.id = ma.patient_id
    LEFT JOIN hms.medications m
      ON m.id = ma.medication_id
      AND m.organization_id = p.organization_id
    LEFT JOIN hms.medication_requests mr
      ON mr.id = ma.medication_request_id
      AND mr.patient_id = ma.patient_id
    LEFT JOIN hms.encounters e
      ON e.id = ma.encounter_id
      AND e.patient_id = ma.patient_id
    LEFT JOIN hms.staff s
      ON s.id = ma.administered_by_staff_id
      AND s.organization_id = p.organization_id
    WHERE ma.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<MedicationAdministrationRow>(
      sql,
      [
        medicationAdministrationId,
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

export async function createMedicationAdministration(
  organizationId: string,
  data: CreateMedicationAdministrationInput
): Promise<MedicationAdministrationRow> {
  const sql = `
    INSERT INTO hms.medication_administrations (
      medication_request_id,
      patient_id,
      encounter_id,
      medication_id,
      administered_by_staff_id,
      administered_at,
      dose_quantity,
      dose_unit,
      route,
      site,
      status,
      not_given_reason,
      note
    )
    SELECT
      $3,
      p.id,
      $4,
      $5,
      $6,
      COALESCE(
        $7::timestamptz,
        now()
      ),
      $8,
      $9,
      $10,
      $11,
      COALESCE(
        $12,
        'completed'
      ),
      $13,
      $14
    FROM hms.patients p
    WHERE p.id = $1
      AND p.organization_id = $2
    RETURNING *;
  `;

  const result =
    await query<MedicationAdministrationRow>(
      sql,
      [
        data.patientId,
        organizationId,
        data.medicationRequestId ??
          null,
        data.encounterId,
        data.medicationId,
        data.administeredByStaffId ??
          null,
        data.administeredAt ?? null,
        data.doseQuantity ?? null,
        data.doseUnit ?? null,
        data.route ?? null,
        data.site ?? null,
        data.status ?? null,
        data.notGivenReason ?? null,
        data.note ?? null,
      ]
    );

  if (
    result.rows.length === 0
  ) {
    throw new Error(
      'PATIENT_NOT_FOUND'
    );
  }

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateMedicationAdministration(
  organizationId: string,
  medicationAdministrationId: string,
  data: UpdateMedicationAdministrationInput
): Promise<MedicationAdministrationRow | null> {
  const sql = `
    UPDATE hms.medication_administrations ma
    SET
      medication_request_id =
        CASE
          WHEN $3::boolean
            THEN $4::uuid
          ELSE ma.medication_request_id
        END,

      patient_id =
        COALESCE(
          $5,
          ma.patient_id
        ),

      encounter_id =
        COALESCE(
          $6,
          ma.encounter_id
        ),

      medication_id =
        COALESCE(
          $7,
          ma.medication_id
        ),

      administered_by_staff_id =
        CASE
          WHEN $8::boolean
            THEN $9::uuid
          ELSE ma.administered_by_staff_id
        END,

      administered_at =
        COALESCE(
          $10::timestamptz,
          ma.administered_at
        ),

      dose_quantity =
        CASE
          WHEN $11::boolean
            THEN $12::numeric
          ELSE ma.dose_quantity
        END,

      dose_unit =
        CASE
          WHEN $13::boolean
            THEN $14::text
          ELSE ma.dose_unit
        END,

      route =
        CASE
          WHEN $15::boolean
            THEN $16::text
          ELSE ma.route
        END,

      site =
        CASE
          WHEN $17::boolean
            THEN $18::text
          ELSE ma.site
        END,

      status =
        COALESCE(
          $19,
          ma.status
        ),

      not_given_reason =
        CASE
          WHEN $20::boolean
            THEN $21::text
          ELSE ma.not_given_reason
        END,

      note =
        CASE
          WHEN $22::boolean
            THEN $23::text
          ELSE ma.note
        END

    FROM hms.patients p

    WHERE ma.id = $1
      AND ma.patient_id = p.id
      AND p.organization_id = $2

    RETURNING ma.*;
  `;

  const result =
    await query<MedicationAdministrationRow>(
      sql,
      [
        medicationAdministrationId,
        organizationId,

        data.medicationRequestId !==
          undefined,
        data.medicationRequestId ??
          null,

        data.patientId ?? null,

        data.encounterId ?? null,

        data.medicationId ?? null,

        data.administeredByStaffId !==
          undefined,
        data.administeredByStaffId ??
          null,

        data.administeredAt ??
          null,

        data.doseQuantity !==
          undefined,
        data.doseQuantity ?? null,

        data.doseUnit !==
          undefined,
        data.doseUnit ?? null,

        data.route !==
          undefined,
        data.route ?? null,

        data.site !==
          undefined,
        data.site ?? null,

        data.status ?? null,

        data.notGivenReason !==
          undefined,
        data.notGivenReason ??
          null,

        data.note !==
          undefined,
        data.note ?? null,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchMedicationAdministrations(
  organizationId: string,
  input: SearchMedicationAdministrationsInput
): Promise<{
  items: MedicationAdministrationRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'p.organization_id = $1',
  ];

  const params: Array<
    string | number
  > = [
    organizationId,
  ];

  let index = 2;

  if (
    input.medicationRequestId
  ) {
    where.push(
      `ma.medication_request_id = $${index}`
    );

    params.push(
      input.medicationRequestId
    );

    index += 1;
  }

  if (input.patientId) {
    where.push(
      `ma.patient_id = $${index}`
    );

    params.push(
      input.patientId
    );

    index += 1;
  }

  if (input.encounterId) {
    where.push(
      `ma.encounter_id = $${index}`
    );

    params.push(
      input.encounterId
    );

    index += 1;
  }

  if (input.medicationId) {
    where.push(
      `ma.medication_id = $${index}`
    );

    params.push(
      input.medicationId
    );

    index += 1;
  }

  if (
    input.administeredByStaffId
  ) {
    where.push(
      `ma.administered_by_staff_id = $${index}`
    );

    params.push(
      input.administeredByStaffId
    );

    index += 1;
  }

  if (input.status) {
    where.push(
      `ma.status = $${index}`
    );

    params.push(
      input.status
    );

    index += 1;
  }

  if (input.route) {
    where.push(
      `ma.route ILIKE $${index}`
    );

    params.push(
      `%${input.route}%`
    );

    index += 1;
  }

  if (input.site) {
    where.push(
      `ma.site ILIKE $${index}`
    );

    params.push(
      `%${input.site}%`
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
    FROM hms.medication_administrations ma
    JOIN hms.patients p
      ON p.id = ma.patient_id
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
      ma.*,
      COALESCE(NULLIF(BTRIM(p.preferred_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name)), '')) AS patient_name,
      p.medical_record_number,
      m.generic_name AS medication_generic_name,
      m.brand_name AS medication_brand_name,
      m.strength AS medication_strength,
      m.dosage_form AS medication_dosage_form,
      mr.prescription_number,
      e.encounter_number,
      COALESCE(NULLIF(BTRIM(s.display_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', s.first_name, s.middle_name, s.last_name)), '')) AS administered_by_staff_name
    FROM hms.medication_administrations ma
    JOIN hms.patients p
      ON p.id = ma.patient_id
    LEFT JOIN hms.medications m
      ON m.id = ma.medication_id
      AND m.organization_id = p.organization_id
    LEFT JOIN hms.medication_requests mr
      ON mr.id = ma.medication_request_id
      AND mr.patient_id = ma.patient_id
    LEFT JOIN hms.encounters e
      ON e.id = ma.encounter_id
      AND e.patient_id = ma.patient_id
    LEFT JOIN hms.staff s
      ON s.id = ma.administered_by_staff_id
      AND s.organization_id = p.organization_id
    WHERE ${whereClause}
    ORDER BY
      ma.administered_at DESC,
      ma.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<MedicationAdministrationRow>(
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
