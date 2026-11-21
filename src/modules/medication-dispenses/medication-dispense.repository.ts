import type { PoolClient } from 'pg';
import { patientSearchSql } from '@/lib/search-sql';
import { query } from '@/lib/database';

import type {
  MedicationDispenseRow,
} from './medication-dispense.types';

import type {
  CreateMedicationDispenseInput,
  SearchMedicationDispensesInput,
  UpdateMedicationDispenseInput,
} from './medication-dispense.validation';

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

/**
 * ============================================================
 * FIND
 * ============================================================
 */

export async function findMedicationDispenseById(
  organizationId: string,
  medicationDispenseId: string
): Promise<MedicationDispenseRow | null> {
  const sql = `
    SELECT md.*,
      COALESCE(NULLIF(BTRIM(p.preferred_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name)), '')) AS patient_name,
      p.medical_record_number,
      m.generic_name AS medication_generic_name,
      m.brand_name AS medication_brand_name,
      m.strength AS medication_strength,
      m.dosage_form AS medication_dosage_form,
      mr.prescription_number,
      e.encounter_number,
      COALESCE(NULLIF(BTRIM(s.display_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', s.first_name, s.middle_name, s.last_name)), '')) AS dispensed_by_staff_name
    FROM hms.medication_dispenses md
    JOIN hms.patients p
      ON p.id = md.patient_id
    LEFT JOIN hms.medications m
      ON m.id = md.medication_id
      AND m.organization_id = p.organization_id
    LEFT JOIN hms.medication_requests mr
      ON mr.id = md.medication_request_id
      AND mr.patient_id = md.patient_id
    LEFT JOIN hms.encounters e
      ON e.id = md.encounter_id
      AND e.patient_id = md.patient_id
    LEFT JOIN hms.staff s
      ON s.id = md.dispensed_by_staff_id
      AND s.organization_id = p.organization_id
    WHERE md.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<MedicationDispenseRow>(
      sql,
      [
        medicationDispenseId,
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

export async function createMedicationDispense(
  organizationId: string,
  data: CreateMedicationDispenseInput,
  client?: PoolClient,
): Promise<MedicationDispenseRow> {
  const sql = `
    INSERT INTO hms.medication_dispenses (
      medication_request_id,
      patient_id,
      medication_id,
      encounter_id,
      dispensed_by_staff_id,
      dispensed_at,
      quantity,
      unit,
      days_supply,
      lot_number,
      expiry_date,
      instructions,
      status,
      metadata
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
      $12,
      $13,
      COALESCE(
        $14,
        'completed'
      ),
      COALESCE(
        $15::jsonb,
        '{}'::jsonb
      )
    FROM hms.patients p
    WHERE p.id = $1
      AND p.organization_id = $2
    RETURNING *;
  `;

  const params = [
        data.patientId,
        organizationId,
        data.medicationRequestId ??
          null,
        data.medicationId,
        data.encounterId ?? null,
        data.dispensedByStaffId ??
          null,
        data.dispensedAt ?? null,
        data.quantity,
        data.unit ?? null,
        data.daysSupply ?? null,
        data.lotNumber ?? null,
        data.expiryDate ?? null,
        data.instructions ?? null,
        data.status ?? null,
        data.metadata
          ? JSON.stringify(
              data.metadata
            )
          : null,
      ];
  const result = client
    ? await client.query<MedicationDispenseRow>(sql, params)
    : await query<MedicationDispenseRow>(sql, params);

  if (result.rows.length === 0) {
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

export async function updateMedicationDispense(
  organizationId: string,
  medicationDispenseId: string,
  data: UpdateMedicationDispenseInput
): Promise<MedicationDispenseRow | null> {
  const sql = `
    UPDATE hms.medication_dispenses md
    SET
      medication_request_id =
        CASE
          WHEN $3::boolean
            THEN $4::uuid
          ELSE md.medication_request_id
        END,

      patient_id =
        COALESCE(
          $5,
          md.patient_id
        ),

      medication_id =
        COALESCE(
          $6,
          md.medication_id
        ),

      encounter_id =
        CASE
          WHEN $7::boolean
            THEN $8::uuid
          ELSE md.encounter_id
        END,

      dispensed_by_staff_id =
        CASE
          WHEN $9::boolean
            THEN $10::uuid
          ELSE md.dispensed_by_staff_id
        END,

      dispensed_at =
        COALESCE(
          $11::timestamptz,
          md.dispensed_at
        ),

      quantity =
        COALESCE(
          $12,
          md.quantity
        ),

      unit =
        CASE
          WHEN $13::boolean
            THEN $14::text
          ELSE md.unit
        END,

      days_supply =
        CASE
          WHEN $15::boolean
            THEN $16::integer
          ELSE md.days_supply
        END,

      lot_number =
        CASE
          WHEN $17::boolean
            THEN $18::text
          ELSE md.lot_number
        END,

      expiry_date =
        CASE
          WHEN $19::boolean
            THEN $20::date
          ELSE md.expiry_date
        END,

      instructions =
        CASE
          WHEN $21::boolean
            THEN $22::text
          ELSE md.instructions
        END,

      status =
        COALESCE(
          $23,
          md.status
        ),

      metadata =
        CASE
          WHEN $24::boolean
            THEN COALESCE(
              $25::jsonb,
              '{}'::jsonb
            )
          ELSE md.metadata
        END

    FROM hms.patients p

    WHERE md.id = $1
      AND md.patient_id = p.id
      AND p.organization_id = $2

    RETURNING md.*;
  `;

  const result =
    await query<MedicationDispenseRow>(
      sql,
      [
        medicationDispenseId,
        organizationId,

        data.medicationRequestId !==
          undefined,
        data.medicationRequestId ??
          null,

        data.patientId ?? null,

        data.medicationId ?? null,

        data.encounterId !==
          undefined,
        data.encounterId ?? null,

        data.dispensedByStaffId !==
          undefined,
        data.dispensedByStaffId ??
          null,

        data.dispensedAt ?? null,

        data.quantity ?? null,

        data.unit !== undefined,
        data.unit ?? null,

        data.daysSupply !== undefined,
        data.daysSupply ?? null,

        data.lotNumber !== undefined,
        data.lotNumber ?? null,

        data.expiryDate !== undefined,
        data.expiryDate ?? null,

        data.instructions !== undefined,
        data.instructions ?? null,

        data.status ?? null,

        data.metadata !== undefined,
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
 * DELETE
 * ============================================================
 */

export async function deleteMedicationDispense(
  organizationId: string,
  medicationDispenseId: string
): Promise<boolean> {
  const sql = `
    DELETE FROM hms.medication_dispenses md
    USING hms.patients p
    WHERE md.id = $1
      AND md.patient_id = p.id
      AND p.organization_id = $2;
  `;

  const result =
    await query(
      sql,
      [
        medicationDispenseId,
        organizationId,
      ]
    );

  return (
    result.rowCount === 1
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchMedicationDispenses(
  organizationId: string,
  input: SearchMedicationDispensesInput
): Promise<{
  items: MedicationDispenseRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'p.organization_id = $1',
  ];

  const params: Array<
    string | number | boolean
  > = [
    organizationId,
  ];

  let index = 2;

  if (
    input.medicationRequestId
  ) {
    where.push(
      `md.medication_request_id = $${index}`
    );

    params.push(
      input.medicationRequestId
    );

    index += 1;
  }

  if (input.patientId) {
    where.push(
      `md.patient_id = $${index}`
    );

    params.push(
      input.patientId
    );

    index += 1;
  }

  if (input.medicationId) {
    where.push(
      `md.medication_id = $${index}`
    );

    params.push(
      input.medicationId
    );

    index += 1;
  }

  if (input.encounterId) {
    where.push(
      `md.encounter_id = $${index}`
    );

    params.push(
      input.encounterId
    );

    index += 1;
  }

  if (
    input.dispensedByStaffId
  ) {
    where.push(
      `md.dispensed_by_staff_id = $${index}`
    );

    params.push(
      input.dispensedByStaffId
    );

    index += 1;
  }

  if (input.status) {
    where.push(
      `md.status = $${index}`
    );

    params.push(
      input.status
    );

    index += 1;
  }

  if (input.lotNumber) {
    where.push(
      `(md.lot_number ILIKE $${index} OR ${patientSearchSql('p', `$${index}`)})`
    );

    params.push(
      `%${input.lotNumber}%`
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
    FROM hms.medication_dispenses md
    JOIN hms.patients p
      ON p.id = md.patient_id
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
      md.*,
      COALESCE(NULLIF(BTRIM(p.preferred_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name)), '')) AS patient_name,
      p.medical_record_number,
      m.generic_name AS medication_generic_name,
      m.brand_name AS medication_brand_name,
      m.strength AS medication_strength,
      m.dosage_form AS medication_dosage_form,
      mr.prescription_number,
      e.encounter_number,
      COALESCE(NULLIF(BTRIM(s.display_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', s.first_name, s.middle_name, s.last_name)), '')) AS dispensed_by_staff_name
    FROM hms.medication_dispenses md
    JOIN hms.patients p
      ON p.id = md.patient_id
    LEFT JOIN hms.medications m
      ON m.id = md.medication_id
      AND m.organization_id = p.organization_id
    LEFT JOIN hms.medication_requests mr
      ON mr.id = md.medication_request_id
      AND mr.patient_id = md.patient_id
    LEFT JOIN hms.encounters e
      ON e.id = md.encounter_id
      AND e.patient_id = md.patient_id
    LEFT JOIN hms.staff s
      ON s.id = md.dispensed_by_staff_id
      AND s.organization_id = p.organization_id
    WHERE ${whereClause}
    ORDER BY
      md.dispensed_at DESC,
      md.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<MedicationDispenseRow>(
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
