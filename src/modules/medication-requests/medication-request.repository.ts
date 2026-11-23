import type { PoolClient } from 'pg';
import { patientSearchSql } from '@/lib/search-sql';

import { query, transaction } from '@/lib/database';

import type {
  MedicationRequestRow,
} from './medication-request.types';

import type {
  CreateMedicationRequestInput,
  SearchMedicationRequestsInput,
  UpdateMedicationRequestInput,
} from './medication-request.validation';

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

export async function findMedicationRequestById(
  organizationId: string,
  medicationRequestId: string
): Promise<MedicationRequestRow | null> {
  const sql = `
    SELECT mr.*,
      COALESCE(NULLIF(BTRIM(p.preferred_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name)), '')) AS patient_name,
      p.medical_record_number,
      m.generic_name AS medication_generic_name,
      m.brand_name AS medication_brand_name,
      m.strength AS medication_strength,
      m.dosage_form AS medication_dosage_form,
      e.encounter_number,
      COALESCE(NULLIF(BTRIM(s.display_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', s.first_name, s.middle_name, s.last_name)), '')) AS requested_by_staff_name,
      (SELECT COALESCE(SUM(md.quantity), 0) FROM hms.medication_dispenses md WHERE md.medication_request_id = mr.id AND md.status NOT IN ('cancelled', 'entered-in-error'))::text AS dispensed_quantity
    FROM hms.medication_requests mr
    JOIN hms.patients p
      ON p.id = mr.patient_id
    LEFT JOIN hms.medications m
      ON m.id = mr.medication_id
      AND m.organization_id = p.organization_id
    LEFT JOIN hms.encounters e
      ON e.id = mr.encounter_id
      AND e.patient_id = mr.patient_id
    LEFT JOIN hms.staff s
      ON s.id = mr.requested_by_staff_id
      AND s.organization_id = p.organization_id
    WHERE mr.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<MedicationRequestRow>(
      sql,
      [
        medicationRequestId,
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

/** RX-<year>-NNNNNN, continuing from the highest generated number this year in the organization. */
export function formatPrescriptionNumber(year: number, sequence: number) {
  return `RX-${year}-${String(sequence).padStart(6, '0')}`;
}

async function nextPrescriptionNumber(client: PoolClient, organizationId: string) {
  const year = new Date().getUTCFullYear();
  const r = await client.query<{ last: number | null }>(
    `SELECT MAX(substring(mr.prescription_number FROM '^RX-[0-9]{4}-([0-9]{6})$')::int) AS last
       FROM hms.medication_requests mr JOIN hms.patients p ON p.id = mr.patient_id
      WHERE p.organization_id = $1 AND mr.prescription_number LIKE $2`,
    [organizationId, `RX-${year}-%`]);
  return formatPrescriptionNumber(year, (r.rows[0]?.last ?? 0) + 1);
}

export async function createMedicationRequest(
  organizationId: string,
  data: CreateMedicationRequestInput
): Promise<MedicationRequestRow> {
  const sql = `
    INSERT INTO hms.medication_requests (
      patient_id,
      encounter_id,
      medication_id,
      prescription_number,
      status,
      intent,
      priority,
      requested_by_staff_id,
      authored_at,
      dose_text,
      dose_quantity,
      dose_unit,
      route,
      frequency_text,
      frequency_per_day,
      duration_days,
      quantity_prescribed,
      refills_allowed,
      start_at,
      end_at,
      as_needed,
      as_needed_reason,
      instructions,
      reason,
      discontinued_at,
      discontinued_by_staff_id,
      discontinuation_reason,
      metadata
    )
    SELECT
      p.id,
      $3,
      $4,
      $5,
      COALESCE($6, 'active'),
      COALESCE($7, 'order'),
      $8,
      $9,
      COALESCE($10::timestamptz, now()),
      $11,
      $12,
      $13,
      $14,
      $15,
      $16,
      $17,
      $18,
      COALESCE($19, 0),
      $20,
      $21,
      COALESCE($22, false),
      $23,
      $24,
      $25,
      $26,
      $27,
      $28,
      COALESCE($29::jsonb, '{}'::jsonb)
    FROM hms.patients p
    WHERE p.id = $1
      AND p.organization_id = $2
    RETURNING *;
  `;

  return transaction(async (client) => {
  // Generated RX numbers are serialized per organization so two requests never share one.
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${organizationId}:prescription-number`]);
  const prescriptionNumber = data.prescriptionNumber?.trim() || await nextPrescriptionNumber(client, organizationId);
  const result =
    await client.query<MedicationRequestRow>(
      sql,
      [
        // $1
        data.patientId,

        // $2
        organizationId,

        // $3
        data.encounterId ?? null,

        // $4
        data.medicationId,

        // $5
        prescriptionNumber,

        // $6
        data.status ?? null,

        // $7
        data.intent ?? null,

        // $8
        data.priority ?? null,

        // $9
        data.requestedByStaffId ?? null,

        // $10
        data.authoredAt ?? null,

        // $11
        data.doseText ?? null,

        // $12
        data.doseQuantity ?? null,

        // $13
        data.doseUnit ?? null,

        // $14
        data.route ?? null,

        // $15
        data.frequencyText ?? null,

        // $16
        data.frequencyPerDay ?? null,

        // $17
        data.durationDays ?? null,

        // $18
        data.quantityPrescribed ?? null,

        // $19
        data.refillsAllowed ?? null,

        // $20
        data.startAt ?? null,

        // $21
        data.endAt ?? null,

        // $22
        data.asNeeded ?? null,

        // $23
        data.asNeededReason ?? null,

        // $24
        data.instructions ?? null,

        // $25
        data.reason ?? null,

        // $26
        data.discontinuedAt ?? null,

        // $27
        data.discontinuedByStaffId ?? null,

        // $28
        data.discontinuationReason ?? null,

        // $29
        data.metadata
          ? JSON.stringify(data.metadata)
          : null,
      ]
    );

  if (result.rows.length === 0) {
    throw new Error(
      'PATIENT_NOT_FOUND'
    );
  }

  return result.rows[0];
  });
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateMedicationRequest(
  organizationId: string,
  medicationRequestId: string,
  data: UpdateMedicationRequestInput
): Promise<MedicationRequestRow | null> {
  const sql = `
    UPDATE hms.medication_requests mr
    SET
      patient_id =
        COALESCE(
          $3,
          mr.patient_id
        ),

      encounter_id =
        CASE
          WHEN $4::boolean
            THEN $5::uuid
          ELSE mr.encounter_id
        END,

      medication_id =
        COALESCE(
          $6,
          mr.medication_id
        ),

      prescription_number =
        CASE
          WHEN $7::boolean
            THEN $8::text
          ELSE mr.prescription_number
        END,

      status =
        COALESCE(
          $9,
          mr.status
        ),

      intent =
        COALESCE(
          $10,
          mr.intent
        ),

      priority =
        CASE
          WHEN $11::boolean
            THEN $12::text
          ELSE mr.priority
        END,

      requested_by_staff_id =
        CASE
          WHEN $13::boolean
            THEN $14::uuid
          ELSE mr.requested_by_staff_id
        END,

      authored_at =
        COALESCE(
          $15::timestamptz,
          mr.authored_at
        ),

      dose_text =
        CASE
          WHEN $16::boolean
            THEN $17::text
          ELSE mr.dose_text
        END,

      dose_quantity =
        CASE
          WHEN $18::boolean
            THEN $19::numeric
          ELSE mr.dose_quantity
        END,

      dose_unit =
        CASE
          WHEN $20::boolean
            THEN $21::text
          ELSE mr.dose_unit
        END,

      route =
        CASE
          WHEN $22::boolean
            THEN $23::text
          ELSE mr.route
        END,

      frequency_text =
        CASE
          WHEN $24::boolean
            THEN $25::text
          ELSE mr.frequency_text
        END,

      frequency_per_day =
        CASE
          WHEN $26::boolean
            THEN $27::numeric
          ELSE mr.frequency_per_day
        END,

      duration_days =
        CASE
          WHEN $28::boolean
            THEN $29::integer
          ELSE mr.duration_days
        END,

      quantity_prescribed =
        CASE
          WHEN $30::boolean
            THEN $31::numeric
          ELSE mr.quantity_prescribed
        END,

      refills_allowed =
        CASE
          WHEN $32::boolean
            THEN $33::integer
          ELSE mr.refills_allowed
        END,

      start_at =
        CASE
          WHEN $34::boolean
            THEN $35::timestamptz
          ELSE mr.start_at
        END,

      end_at =
        CASE
          WHEN $36::boolean
            THEN $37::timestamptz
          ELSE mr.end_at
        END,

      as_needed =
        COALESCE(
          $38,
          mr.as_needed
        ),

      as_needed_reason =
        CASE
          WHEN $39::boolean
            THEN $40::text
          ELSE mr.as_needed_reason
        END,

      instructions =
        CASE
          WHEN $41::boolean
            THEN $42::text
          ELSE mr.instructions
        END,

      reason =
        CASE
          WHEN $43::boolean
            THEN $44::text
          ELSE mr.reason
        END,

      discontinued_at =
        CASE
          WHEN $45::boolean
            THEN $46::timestamptz
          ELSE mr.discontinued_at
        END,

      discontinued_by_staff_id =
        CASE
          WHEN $47::boolean
            THEN $48::uuid
          ELSE mr.discontinued_by_staff_id
        END,

      discontinuation_reason =
        CASE
          WHEN $49::boolean
            THEN $50::text
          ELSE mr.discontinuation_reason
        END,

      metadata =
        CASE
          WHEN $51::boolean
            THEN COALESCE(
              $52::jsonb,
              '{}'::jsonb
            )
          ELSE mr.metadata
        END

    FROM hms.patients p

    WHERE mr.id = $1
      AND mr.patient_id = p.id
      AND p.organization_id = $2

    RETURNING mr.*;
  `;

  const result =
    await query<MedicationRequestRow>(
      sql,
      [
        medicationRequestId,
        organizationId,

        data.patientId ?? null,

        data.encounterId !==
          undefined,
        data.encounterId ?? null,

        data.medicationId ?? null,

        data.prescriptionNumber !==
          undefined,
        data.prescriptionNumber ??
          null,

        data.status ?? null,

        data.intent ?? null,

        data.priority !==
          undefined,
        data.priority ?? null,

        data.requestedByStaffId !==
          undefined,
        data.requestedByStaffId ??
          null,

        data.authoredAt ?? null,

        data.doseText !==
          undefined,
        data.doseText ?? null,

        data.doseQuantity !==
          undefined,
        data.doseQuantity ?? null,

        data.doseUnit !==
          undefined,
        data.doseUnit ?? null,

        data.route !==
          undefined,
        data.route ?? null,

        data.frequencyText !==
          undefined,
        data.frequencyText ?? null,

        data.frequencyPerDay !==
          undefined,
        data.frequencyPerDay ?? null,

        data.durationDays !==
          undefined,
        data.durationDays ?? null,

        data.quantityPrescribed !==
          undefined,
        data.quantityPrescribed ??
          null,

        data.refillsAllowed !==
          undefined,
        data.refillsAllowed ?? null,

        data.startAt !==
          undefined,
        data.startAt ?? null,

        data.endAt !==
          undefined,
        data.endAt ?? null,

        data.asNeeded ?? null,

        data.asNeededReason !==
          undefined,
        data.asNeededReason ?? null,

        data.instructions !==
          undefined,
        data.instructions ?? null,

        data.reason !==
          undefined,
        data.reason ?? null,

        data.discontinuedAt !==
          undefined,
        data.discontinuedAt ??
          null,

        data.discontinuedByStaffId !==
          undefined,
        data.discontinuedByStaffId ??
          null,

        data.discontinuationReason !==
          undefined,
        data.discontinuationReason ??
          null,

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

export async function searchMedicationRequests(
  organizationId: string,
  input: SearchMedicationRequestsInput
): Promise<{
  items: MedicationRequestRow[];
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

  if (input.patientId) {
    where.push(
      `mr.patient_id = $${index}`
    );

    params.push(
      input.patientId
    );

    index += 1;
  }

  if (input.encounterId) {
    where.push(
      `mr.encounter_id = $${index}`
    );

    params.push(
      input.encounterId
    );

    index += 1;
  }

  if (input.medicationId) {
    where.push(
      `mr.medication_id = $${index}`
    );

    params.push(
      input.medicationId
    );

    index += 1;
  }

  if (input.prescriptionNumber) {
    where.push(
      `(mr.prescription_number ILIKE $${index} OR ${patientSearchSql('p', `$${index}`)})`
    );

    params.push(
      `%${input.prescriptionNumber}%`
    );

    index += 1;
  }

  if (input.status) {
    where.push(
      `mr.status = $${index}`
    );

    params.push(
      input.status
    );

    index += 1;
  }

  if (input.intent) {
    where.push(
      `mr.intent = $${index}`
    );

    params.push(
      input.intent
    );

    index += 1;
  }

  if (input.priority) {
    where.push(
      `mr.priority = $${index}`
    );

    params.push(
      input.priority
    );

    index += 1;
  }

  if (input.requestedByStaffId) {
    where.push(
      `mr.requested_by_staff_id = $${index}`
    );

    params.push(
      input.requestedByStaffId
    );

    index += 1;
  }

  if (input.asNeeded !== undefined) {
    where.push(
      `mr.as_needed = $${index}`
    );

    params.push(
      input.asNeeded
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
    FROM hms.medication_requests mr
    JOIN hms.patients p
      ON p.id = mr.patient_id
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
      mr.*,
      COALESCE(NULLIF(BTRIM(p.preferred_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name)), '')) AS patient_name,
      p.medical_record_number,
      m.generic_name AS medication_generic_name,
      m.brand_name AS medication_brand_name,
      m.strength AS medication_strength,
      m.dosage_form AS medication_dosage_form,
      e.encounter_number,
      COALESCE(NULLIF(BTRIM(s.display_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', s.first_name, s.middle_name, s.last_name)), '')) AS requested_by_staff_name,
      (SELECT COALESCE(SUM(md.quantity), 0) FROM hms.medication_dispenses md WHERE md.medication_request_id = mr.id AND md.status NOT IN ('cancelled', 'entered-in-error'))::text AS dispensed_quantity
    FROM hms.medication_requests mr
    JOIN hms.patients p
      ON p.id = mr.patient_id
    LEFT JOIN hms.medications m
      ON m.id = mr.medication_id
      AND m.organization_id = p.organization_id
    LEFT JOIN hms.encounters e
      ON e.id = mr.encounter_id
      AND e.patient_id = mr.patient_id
    LEFT JOIN hms.staff s
      ON s.id = mr.requested_by_staff_id
      AND s.organization_id = p.organization_id
    WHERE ${whereClause}
    ORDER BY
      mr.authored_at DESC,
      mr.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<MedicationRequestRow>(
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
