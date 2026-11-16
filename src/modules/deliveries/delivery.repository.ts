import { query } from '@/lib/database';

import type {
  DeliveryRow,
} from './delivery.types';

import type {
  CreateDeliveryInput,
  SearchDeliveryInput,
  UpdateDeliveryInput,
} from './delivery.validation';

/**
 * ============================================================
 * PATIENT
 * ============================================================
 */

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.patients p
    WHERE p.id = $1::uuid
      AND p.organization_id = $2::uuid
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        patientId,
        organizationId,
      ]
    );

  return result.rows.length >
    0;
}

/**
 * ============================================================
 * ENCOUNTER
 * ============================================================
 */

export async function encounterBelongsToOrganization(
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.encounters e
    JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE e.id = $1::uuid
      AND f.organization_id = $2::uuid
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        encounterId,
        organizationId,
      ]
    );

  return result.rows.length >
    0;
}

export async function encounterBelongsToPatient(
  encounterId: string,
  patientId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.encounters e
    WHERE e.id = $1::uuid
      AND e.patient_id = $2::uuid
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        encounterId,
        patientId,
      ]
    );

  return result.rows.length >
    0;
}

/**
 * ============================================================
 * STAFF
 * ============================================================
 */

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.staff s
    WHERE s.id = $1::uuid
      AND s.organization_id = $2::uuid
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        staffId,
        organizationId,
      ]
    );

  return result.rows.length >
    0;
}

/**
 * ============================================================
 * ANTENATAL
 * ============================================================
 */

export async function antenatalBelongsToPatientAndOrganization(
  antenatalId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.antenatal_records a
    JOIN hms.patients p
      ON p.id = a.patient_id
    WHERE a.id = $1::uuid
      AND a.patient_id = $2::uuid
      AND p.organization_id = $3::uuid
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        antenatalId,
        patientId,
        organizationId,
      ]
    );

  return result.rows.length >
    0;
}

/**
 * ============================================================
 * LABOR
 * ============================================================
 */

export async function laborBelongsToPatientAndOrganization(
  laborId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.labor_records l
    JOIN hms.patients p
      ON p.id = l.patient_id
    WHERE l.id = $1::uuid
      AND l.patient_id = $2::uuid
      AND p.organization_id = $3::uuid
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        laborId,
        patientId,
        organizationId,
      ]
    );

  return result.rows.length >
    0;
}

/**
 * ============================================================
 * FIND DELIVERY
 * ============================================================
 */

export async function findDeliveryById(
  organizationId: string,
  deliveryId: string
): Promise<DeliveryRow | null> {
  const sql = `
    SELECT
      d.*
    FROM hms.delivery_records d
    JOIN hms.patients p
      ON p.id = d.patient_id
    WHERE d.id = $1::uuid
      AND p.organization_id = $2::uuid
    LIMIT 1;
  `;

  const result =
    await query<DeliveryRow>(
      sql,
      [
        deliveryId,
        organizationId,
      ]
    );

  return result.rows[0] ??
    null;
}

/**
 * ============================================================
 * FIND NUMBER
 * ============================================================
 */

export async function findDeliveryByNumber(
  deliveryNumber: string
): Promise<DeliveryRow | null> {
  const sql = `
    SELECT *
    FROM hms.delivery_records
    WHERE delivery_number = $1::text
    LIMIT 1;
  `;

  const result =
    await query<DeliveryRow>(
      sql,
      [deliveryNumber]
    );

  return result.rows[0] ??
    null;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createDelivery(
  organizationId: string,
  data: CreateDeliveryInput
): Promise<DeliveryRow> {
  const sql = `
    INSERT INTO hms.delivery_records (
      patient_id,
      encounter_id,
      antenatal_id,
      labor_id,
      delivery_number,
      delivery_at,
      delivery_mode,
      indication,
      place_of_delivery,
      delivering_staff_id,
      assistant_staff_id,
      anesthesia_type,
      analgesia_given,
      episiotomy,
      perineal_tear_degree,
      placenta_delivery_at,
      placenta_complete,
      estimated_blood_loss_ml,
      maternal_complications,
      maternal_condition,
      postpartum_hemorrhage,
      hemorrhage_management,
      cord_clamping,
      cord_complications,
      cord_blood_collected,
      number_of_newborns,
      birth_summary,
      immediate_maternal_plan,
      newborn_plan,
      status,
      notes,
      metadata
    )
    SELECT
      p.id,
      $3::uuid,
      $4::uuid,
      $5::uuid,
      $6::text,
      $7::timestamptz,
      $8::text,
      $9::text,
      $10::text,
      $11::uuid,
      $12::uuid,
      $13::text,
      $14::text,
      $15::boolean,
      $16::text,
      $17::timestamptz,
      $18::boolean,
      $19::numeric,
      $20::text,
      $21::text,
      COALESCE($22::boolean, false),
      $23::text,
      $24::text,
      $25::text,
      COALESCE($26::boolean, false),
      COALESCE($27::integer, 1),
      $28::text,
      $29::text,
      $30::text,
      COALESCE($31::text, 'completed'),
      $32::text,
      $33::jsonb
    FROM hms.patients p
    WHERE p.id = $1::uuid
      AND p.organization_id = $2::uuid
    RETURNING *;
  `;

  const result =
    await query<DeliveryRow>(
      sql,
      [
        data.patientId,

        organizationId,

        data.encounterId ??
          null,

        data.antenatalId ??
          null,

        data.laborId ??
          null,

        data.deliveryNumber,

        data.deliveryAt,

        data.deliveryMode,

        data.indication ??
          null,

        data.placeOfDelivery ??
          null,

        data.deliveringStaffId ??
          null,

        data.assistantStaffId ??
          null,

        data.anesthesiaType ??
          null,

        data.analgesiaGiven ??
          null,

        data.episiotomy ??
          null,

        data.perinealTearDegree ??
          null,

        data.placentaDeliveryAt ??
          null,

        data.placentaComplete ??
          null,

        data.estimatedBloodLossMl ??
          null,

        data.maternalComplications ??
          null,

        data.maternalCondition ??
          null,

        data.postpartumHemorrhage ??
          false,

        data.hemorrhageManagement ??
          null,

        data.cordClamping ??
          null,

        data.cordComplications ??
          null,

        data.cordBloodCollected ??
          false,

        data.numberOfNewborns ??
          1,

        data.birthSummary ??
          null,

        data.immediateMaternalPlan ??
          null,

        data.newbornPlan ??
          null,

        data.status ??
          'completed',

        data.notes ??
          null,

        JSON.stringify(
          data.metadata ??
            {}
        ),
      ]
    );

  if (
    result.rows.length ===
    0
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

export async function updateDelivery(
  organizationId: string,
  deliveryId: string,
  data: UpdateDeliveryInput
): Promise<DeliveryRow | null> {
  const sql = `
    UPDATE hms.delivery_records d
    SET
      patient_id =
        COALESCE(
          $3::uuid,
          d.patient_id
        ),

      encounter_id =
        CASE
          WHEN $4::boolean
            THEN $5::uuid
          ELSE d.encounter_id
        END,

      antenatal_id =
        CASE
          WHEN $6::boolean
            THEN $7::uuid
          ELSE d.antenatal_id
        END,

      labor_id =
        CASE
          WHEN $8::boolean
            THEN $9::uuid
          ELSE d.labor_id
        END,

      delivery_number =
        COALESCE(
          $10::text,
          d.delivery_number
        ),

      delivery_at =
        COALESCE(
          $11::timestamptz,
          d.delivery_at
        ),

      delivery_mode =
        COALESCE(
          $12::text,
          d.delivery_mode
        ),

      indication =
        CASE
          WHEN $13::boolean
            THEN $14::text
          ELSE d.indication
        END,

      place_of_delivery =
        CASE
          WHEN $15::boolean
            THEN $16::text
          ELSE d.place_of_delivery
        END,

      delivering_staff_id =
        CASE
          WHEN $17::boolean
            THEN $18::uuid
          ELSE d.delivering_staff_id
        END,

      assistant_staff_id =
        CASE
          WHEN $19::boolean
            THEN $20::uuid
          ELSE d.assistant_staff_id
        END,

      anesthesia_type =
        CASE
          WHEN $21::boolean
            THEN $22::text
          ELSE d.anesthesia_type
        END,

      analgesia_given =
        CASE
          WHEN $23::boolean
            THEN $24::text
          ELSE d.analgesia_given
        END,

      episiotomy =
        CASE
          WHEN $25::boolean
            THEN $26::boolean
          ELSE d.episiotomy
        END,

      perineal_tear_degree =
        CASE
          WHEN $27::boolean
            THEN $28::text
          ELSE d.perineal_tear_degree
        END,

      placenta_delivery_at =
        CASE
          WHEN $29::boolean
            THEN $30::timestamptz
          ELSE d.placenta_delivery_at
        END,

      placenta_complete =
        CASE
          WHEN $31::boolean
            THEN $32::boolean
          ELSE d.placenta_complete
        END,

      estimated_blood_loss_ml =
        CASE
          WHEN $33::boolean
            THEN $34::numeric
          ELSE d.estimated_blood_loss_ml
        END,

      maternal_complications =
        CASE
          WHEN $35::boolean
            THEN $36::text
          ELSE d.maternal_complications
        END,

      maternal_condition =
        CASE
          WHEN $37::boolean
            THEN $38::text
          ELSE d.maternal_condition
        END,

      postpartum_hemorrhage =
        COALESCE(
          $39::boolean,
          d.postpartum_hemorrhage
        ),

      hemorrhage_management =
        CASE
          WHEN $40::boolean
            THEN $41::text
          ELSE d.hemorrhage_management
        END,

      cord_clamping =
        CASE
          WHEN $42::boolean
            THEN $43::text
          ELSE d.cord_clamping
        END,

      cord_complications =
        CASE
          WHEN $44::boolean
            THEN $45::text
          ELSE d.cord_complications
        END,

      cord_blood_collected =
        COALESCE(
          $46::boolean,
          d.cord_blood_collected
        ),

      number_of_newborns =
        COALESCE(
          $47::integer,
          d.number_of_newborns
        ),

      birth_summary =
        CASE
          WHEN $48::boolean
            THEN $49::text
          ELSE d.birth_summary
        END,

      immediate_maternal_plan =
        CASE
          WHEN $50::boolean
            THEN $51::text
          ELSE d.immediate_maternal_plan
        END,

      newborn_plan =
        CASE
          WHEN $52::boolean
            THEN $53::text
          ELSE d.newborn_plan
        END,

      status =
        COALESCE(
          $54::text,
          d.status
        ),

      notes =
        CASE
          WHEN $55::boolean
            THEN $56::text
          ELSE d.notes
        END,

      metadata =
        CASE
          WHEN $57::boolean
            THEN d.metadata ||
              $58::jsonb
          ELSE d.metadata
        END,

      updated_at = NOW()

    FROM hms.patients p

    WHERE d.id = $1::uuid
      AND p.id = d.patient_id
      AND p.organization_id = $2::uuid

    RETURNING d.*;
  `;

  const result =
    await query<DeliveryRow>(
      sql,
      [
        deliveryId,
        organizationId,

        data.patientId ??
          null,

        data.encounterId !==
          undefined,
        data.encounterId ??
          null,

        data.antenatalId !==
          undefined,
        data.antenatalId ??
          null,

        data.laborId !==
          undefined,
        data.laborId ??
          null,

        data.deliveryNumber ??
          null,

        data.deliveryAt ??
          null,

        data.deliveryMode ??
          null,

        data.indication !==
          undefined,
        data.indication ??
          null,

        data.placeOfDelivery !==
          undefined,
        data.placeOfDelivery ??
          null,

        data.deliveringStaffId !==
          undefined,
        data.deliveringStaffId ??
          null,

        data.assistantStaffId !==
          undefined,
        data.assistantStaffId ??
          null,

        data.anesthesiaType !==
          undefined,
        data.anesthesiaType ??
          null,

        data.analgesiaGiven !==
          undefined,
        data.analgesiaGiven ??
          null,

        data.episiotomy !==
          undefined,
        data.episiotomy ??
          null,

        data.perinealTearDegree !==
          undefined,
        data.perinealTearDegree ??
          null,

        data.placentaDeliveryAt !==
          undefined,
        data.placentaDeliveryAt ??
          null,

        data.placentaComplete !==
          undefined,
        data.placentaComplete ??
          null,

        data.estimatedBloodLossMl !==
          undefined,
        data.estimatedBloodLossMl ??
          null,

        data.maternalComplications !==
          undefined,
        data.maternalComplications ??
          null,

        data.maternalCondition !==
          undefined,
        data.maternalCondition ??
          null,

        data.postpartumHemorrhage ??
          null,

        data.hemorrhageManagement !==
          undefined,
        data.hemorrhageManagement ??
          null,

        data.cordClamping !==
          undefined,
        data.cordClamping ??
          null,

        data.cordComplications !==
          undefined,
        data.cordComplications ??
          null,

        data.cordBloodCollected ??
          null,

        data.numberOfNewborns ??
          null,

        data.birthSummary !==
          undefined,
        data.birthSummary ??
          null,

        data.immediateMaternalPlan !==
          undefined,
        data.immediateMaternalPlan ??
          null,

        data.newbornPlan !==
          undefined,
        data.newbornPlan ??
          null,

        data.status ??
          null,

        data.notes !==
          undefined,
        data.notes ??
          null,

        Object.keys(
          data.metadata ?? {}
        ).length > 0,

        JSON.stringify(
          data.metadata ??
            {}
        ),
      ]
    );

  return result.rows[0] ??
    null;
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchDeliveries(
  organizationId: string,
  input: SearchDeliveryInput
): Promise<{
  items: DeliveryRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'p.organization_id = $1::uuid',
  ];

  const params: (
    | string
    | number
    | boolean
  )[] = [
    organizationId,
  ];

  let index = 2;

  if (input.patientId) {
    where.push(
      `d.patient_id = $${index}::uuid`
    );

    params.push(
      input.patientId
    );

    index++;
  }

  if (input.encounterId) {
    where.push(
      `d.encounter_id = $${index}::uuid`
    );

    params.push(
      input.encounterId
    );

    index++;
  }

  if (input.antenatalId) {
    where.push(
      `d.antenatal_id = $${index}::uuid`
    );

    params.push(
      input.antenatalId
    );

    index++;
  }

  if (input.laborId) {
    where.push(
      `d.labor_id = $${index}::uuid`
    );

    params.push(
      input.laborId
    );

    index++;
  }

  if (input.deliveryNumber) {
    where.push(
      `d.delivery_number ILIKE $${index}`
    );

    params.push(
      `%${input.deliveryNumber}%`
    );

    index++;
  }

  if (input.deliveryMode) {
    where.push(
      `d.delivery_mode = $${index}`
    );

    params.push(
      input.deliveryMode
    );

    index++;
  }

  if (input.status) {
    where.push(
      `d.status = $${index}`
    );

    params.push(
      input.status
    );

    index++;
  }

  if (
    input.deliveringStaffId
  ) {
    where.push(
      `d.delivering_staff_id = $${index}::uuid`
    );

    params.push(
      input.deliveringStaffId
    );

    index++;
  }

  const whereClause =
    where.join(
      '\n      AND '
    );

  const countSql = `
    SELECT
      COUNT(*)::int AS total
    FROM hms.delivery_records d
    JOIN hms.patients p
      ON p.id = d.patient_id
    WHERE ${whereClause};
  `;

  const countResult =
    await query<{
      total: number;
    }>(
      countSql,
      params
    );

  const total =
    countResult.rows[0]?.total ??
    0;

  const dataSql = `
    SELECT
      d.*
    FROM hms.delivery_records d
    JOIN hms.patients p
      ON p.id = d.patient_id
    WHERE ${whereClause}
    ORDER BY
      d.delivery_at DESC,
      d.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<DeliveryRow>(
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